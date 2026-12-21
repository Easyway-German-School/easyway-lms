import type { Prisma } from "@prisma/client";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { REGISTRATION_FEE, requiredDepositFor, tuitionFeeFor, isReceivedPayment, isRegistrationFeePayment } from "@/lib/payment";
import { NextResponse } from "next/server";
import { mayAutoCreateStudent } from "@/lib/candidates";
import { getStudentAccess } from "@/lib/student-access";
import { repairStudentNamedTutors } from "@/lib/tutor-rehome";

const STUDENT_INCLUDE = {
  user: true,
  // Tuition is priced by branch as well as level.
  branch: { select: { name: true } },
  // Group and private students both read this; status is needed so an inactive
  // primary can be repaired before the dashboard shows their name.
  tutor: {
    select: {
      id: true,
      status: true,
      photoUrl: true,
      specialization: true,
      bio: true,
      user: { select: { name: true } },
    },
  },
  enrollments: {
    include: {
      pathway: true,
    },
  },
  payments: { where: { deletedAt: null } },
} as const;

export async function GET() {
  const session = await requireAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Fetching (or lazily creating) the Student row gets its own try/catch,
  // separate from the enrichment below: a failure here means there is no real
  // record to fall back to, so the hardcoded placeholder is the honest answer.
  // A failure further down, once a real record is already in hand, is a
  // different situation entirely — see the note on the outer catch below.
  let student: Prisma.StudentGetPayload<{ include: typeof STUDENT_INCLUDE }> | null = null;
  try {
    student = await prisma.student.findUnique({
      where: { userId: session.user.id as string },
      include: STUDENT_INCLUDE,
    });

    if (!student) {
      const userRole = (session.user as { role?: string } | undefined)?.role;
      if (userRole === "LECTURER" || userRole === "ADMIN") {
        return NextResponse.json({
          name: (session.user as any)?.name || "Learner",
          level: "A1",
          pathway: "Language training",
          nextLive: null,
          examReadiness: 0,
          averageGrade: null,
          gradeCount: 0,
          recentGrades: [],
          activePrograms: [],
          outcome: null,
        });
      }

      // An exam candidate has no Student record on purpose; creating one here
      // would quietly promote them into the full student portal.
      if (!(await mayAutoCreateStudent(session.user.id as string))) {
        return NextResponse.json({ error: "Not a student account", candidate: true }, { status: 403 });
      }

      student = await prisma.student.create({
        data: {
          userId: session.user.id as string,
          level: "A1",
          pathway: "Language training",
          examReadiness: 0,
        },
        include: STUDENT_INCLUDE,
      });
    }
  } catch (error) {
    console.error("Student profile lookup/create failed:", error);
    return NextResponse.json({ error: "Unable to load student profile" }, { status: 500 });
  }

  if (!student) {
    return NextResponse.json({ error: "Unable to load student profile" }, { status: 500 });
  }

  try {
    // Stuck links (inactive Adenike still on the file) used to survive until
    // an admin opened Tutors. Repair here so the dashboard and live join see
    // the active tutor immediately.
    const repaired = await repairStudentNamedTutors(student.id).catch((error) => {
      console.error("Student tutor repair failed", error);
      return { moved: 0, unlinked: 0 };
    });
    // A separate `const` from here on, never reassigned, so a reader (and the
    // type checker) doesn't have to track whether the repair above changed it
    // — and so the outer `student` stays the guaranteed-non-null record the
    // catch block below falls back to.
    let current = student;
    if (repaired.moved > 0 || repaired.unlinked > 0) {
      const refetched = await prisma.student.findUnique({
        where: { id: student.id },
        include: STUDENT_INCLUDE,
      });
      if (!refetched) {
        return NextResponse.json({ error: "Unable to load student profile" }, { status: 500 });
      }
      current = refetched;
    }

    const nextPrivateClass = current.classType === "private"
      ? await prisma.privateClass.findFirst({
          where: { studentId: current.id, status: { in: ["scheduled", "postponed"] }, scheduledAt: { gte: new Date() } },
          orderBy: { scheduledAt: "asc" },
          select: { scheduledAt: true, topic: true },
        })
      : null;
    const nextLive = nextPrivateClass
      ? `${nextPrivateClass.scheduledAt.toLocaleString()}${nextPrivateClass.topic ? ` · ${nextPrivateClass.topic}` : ""}`
      : current.nextLive;

    const grades = await prisma.grade.findMany({
      where: { studentId: current.id },
      orderBy: { createdAt: "desc" },
      take: 8,
    });

    // The extra tutors on this student (online / hybrid). The dashboard used to
    // show only the primary, so a student the office had put with two tutors
    // saw one — and a hybrid student never saw their online tutor at all.
    const coTutorRows = await prisma.studentCoTutor.findMany({
      where: { studentId: current.id },
      orderBy: { createdAt: "asc" },
      select: {
        role: true,
        lecturer: { select: { id: true, status: true, user: { select: { name: true } } } },
      },
    });
    const coTutors = coTutorRows
      .filter(
        (row) =>
          row.lecturer &&
          row.lecturer.id !== current.tutor?.id &&
          (row.lecturer.status === "active" ||
            row.lecturer.status === "probation" ||
            row.lecturer.status === "on_leave"),
      )
      .map((row) => ({ id: row.lecturer.id, name: row.lecturer.user?.name ?? null, role: row.role }));

    const feeLookup = { level: current.level, branch: current.branch?.name ?? null, classType: current.classType, pathway: current.pathway };
    const access = await getStudentAccess(current.id);
    const tuitionFee = access?.tuitionFee ?? tuitionFeeFor(feeLookup);
    const registrationFee = REGISTRATION_FEE;
    const requiredDeposit = access?.requiredDeposit ?? requiredDepositFor(feeLookup);
    const totalPaid = access?.totalPaid ?? current.payments
      .filter((payment) => isReceivedPayment(payment.status) && !isRegistrationFeePayment(payment.description))
      .reduce((sum, payment) => sum + payment.amount, 0);
    const registrationPaid = true;
    const depositPaid = access?.depositCleared ?? false;
    const fullPaid = Boolean(access?.depositCleared && access.outstandingBalance <= 0);
    const accessLevel = fullPaid ? "full" : depositPaid ? "partial" : "registered";
    const paymentProgressPercent = access?.feeProgressPercent ?? 0;
    const gradeCount = grades.length;
    const averageGrade = gradeCount > 0 ? Math.round(grades.reduce((sum, grade) => sum + grade.score, 0) / gradeCount) : null;
    const recentGrades = grades.map((grade) => ({
      type: grade.type,
      score: grade.score,
      createdAt: grade.createdAt,
    }));

    const primaryActive =
      current.tutor &&
      (current.tutor.status === "active" ||
        current.tutor.status === "probation" ||
        current.tutor.status === "on_leave");

    return NextResponse.json({
      name: current.user?.name || "Learner",
      studentCode: current.studentCode,
      level: current.level,
      branchName: current.branch?.name ?? null,
      classType: current.classType,
      deliveryMode: current.deliveryMode,
      // Never show an inactive tutor on the dashboard — that is how students
      // kept reading "Frau Adenike" after she left and could not find class.
      tutorId: primaryActive ? current.tutor?.id ?? null : null,
      tutorName: primaryActive ? current.tutor?.user?.name ?? null : null,
      tutorPhotoUrl: primaryActive ? current.tutor?.photoUrl ?? null : null,
      tutorSpecialization: primaryActive ? current.tutor?.specialization ?? null : null,
      tutorBio: primaryActive ? current.tutor?.bio ?? null : null,
      coTutors,
      pathway: current.pathway,
      germanyGoal: current.germanyGoal,
      germanyGoalNote: current.germanyGoalNote,
      nextLive,
      examReadiness: current.examReadiness,
      averageGrade,
      gradeCount,
      recentGrades,
      activePrograms: current.enrollments.map((enrollment) => enrollment.pathway.name),
      outcome: current.outcome,
      paymentSummary: {
        totalPaid,
        currentLevelPaid: access?.currentLevelPaid ?? totalPaid,
        lifetimeOutstanding: access?.lifetimeOutstanding ?? Math.max(0, tuitionFee - totalPaid),
        feeProgressPercent: access?.feeProgressPercent ?? paymentProgressPercent,
        registrationFee,
        requiredDeposit,
        tuitionFee,
        registrationPaid,
        depositPaid,
        fullPaid,
        accessLevel,
        paymentProgressPercent,
      },
    });
  } catch (error) {
    // A REAL student record is already in hand at this point — the lookup
    // above succeeded. What failed is one of the enrichment calls (grades,
    // co-tutors, the access/ledger computation). The old fallback here threw
    // all of that away and answered with a hardcoded "A1, Learner, fullPaid:
    // false" regardless of who was asking — which means a student who had
    // paid in full, on any level, saw their own dashboard call them "Learner"
    // and tell them they had not paid. That is indistinguishable, from the
    // student's side, from the payment never having been recorded at all —
    // exactly the shape of several "I've paid but it's not reflecting"
    // tickets. Answer from the student's own payments instead: no ledger, no
    // access-gate nuance (that is what broke), but true numbers and their
    // real name and level.
    console.error("Student profile enrichment failed, answering from the bare record:", student.id, error);
    const feeLookup = { level: student.level, branch: student.branch?.name ?? null, classType: student.classType, pathway: student.pathway };
    const tuitionFee = tuitionFeeFor(feeLookup);
    const requiredDeposit = requiredDepositFor(feeLookup);
    const totalPaid = student.payments
      .filter((payment) => isReceivedPayment(payment.status) && !isRegistrationFeePayment(payment.description))
      .reduce((sum, payment) => sum + payment.amount, 0);
    const depositPaid = totalPaid >= requiredDeposit;
    const fullPaid = totalPaid >= tuitionFee;
    const feeProgressPercent = tuitionFee > 0 ? Math.min(100, Math.round((totalPaid / tuitionFee) * 100)) : 0;
    return NextResponse.json({
      name: student.user?.name || "Learner",
      studentCode: student.studentCode,
      level: student.level,
      branchName: student.branch?.name ?? null,
      classType: student.classType,
      deliveryMode: student.deliveryMode,
      pathway: student.pathway,
      nextLive: student.nextLive,
      examReadiness: student.examReadiness,
      averageGrade: null,
      gradeCount: 0,
      recentGrades: [],
      activePrograms: [],
      outcome: student.outcome,
      paymentSummary: {
        totalPaid,
        currentLevelPaid: totalPaid,
        lifetimeOutstanding: Math.max(0, tuitionFee - totalPaid),
        feeProgressPercent,
        registrationFee: REGISTRATION_FEE,
        requiredDeposit,
        tuitionFee,
        registrationPaid: true,
        depositPaid,
        fullPaid,
        accessLevel: fullPaid ? "full" : depositPaid ? "partial" : "registered",
        paymentProgressPercent: feeProgressPercent,
      },
    });
  }
}
