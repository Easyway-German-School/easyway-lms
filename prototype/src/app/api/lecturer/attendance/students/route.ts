import { NextRequest, NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { dayKey } from "@/lib/class-sessions";
import { classesHaveBegun } from "@/lib/attendance-guard";
import { readIntakeStartDayOverrides } from "@/lib/intake-server";
import { batchOfAdmission, canonicalBatch } from "@/lib/class-batch";
import {
  belongsToLecturer,
  readAssignment,
  studentWhereForLecturer,
} from "@/lib/lecturer-assignment";

export const dynamic = "force-dynamic";

/**
 * Who a tutor can mark present today.
 *
 * This route used to walk Enrollment rows: Class → Enrollment → Student. Almost
 * no cohort has Enrollment rows — students are grouped by branch + level +
 * sitting, not by enrolment records — so the register came back empty and the
 * "find student" dropdown had nothing in it. That is the bug on the sheet.
 *
 * It now reads the admin-set assignment, the same clause the roster uses, so
 * the register lists exactly the class the tutor was given.
 *
 * `courseId` is still accepted, and still used to narrow the list to one level
 * when a tutor teaches several, but it is no longer what finds the students.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await requireAuthSession();
    if (!session || String(session.user?.role ?? "").toLowerCase() !== "lecturer") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const lecturer = await prisma.lecturer.findUnique({
      where: { userId: session.user.id },
    });
    if (!lecturer) {
      return NextResponse.json({ error: "Lecturer profile not found" }, { status: 404 });
    }

    const dateParam = req.nextUrl.searchParams.get("date");
    if (!dateParam) {
      return NextResponse.json({ error: "A date is required" }, { status: 400 });
    }
    const date = dayKey(dateParam);
    const startDayOverrides = await readIntakeStartDayOverrides(session.user.tenantId ?? null);

    const assignment = readAssignment(lecturer);
    const where = studentWhereForLecturer(assignment, lecturer.id);
    if (!where) {
      // An empty list rather than an error: the page renders it as "no class
      // assigned yet", which is the truth and is actionable.
      return NextResponse.json([]);
    }

    // Optional narrowing to one level, for a tutor who takes more than one.
    const courseId = req.nextUrl.searchParams.get("courseId");
    let levelFilter: string | null = null;
    if (courseId) {
      const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { level: true },
      });
      if (course?.level && assignment.levels.includes(course.level)) {
        levelFilter = course.level;
      }
    }

    const students = await prisma.student.findMany({
      where: {
        ...(where as Record<string, unknown>),
        status: "active",
        ...(levelFilter ? { level: levelFilter } : {}),
      } as any,
      select: {
        id: true,
        branchId: true,
        level: true,
        sessionSlot: true,
        signupSet: true,
        studentCode: true,
        admission: true,
        tutorId: true,
        classType: true,
        coTutors: { select: { lecturerId: true } },
        classesStartedAt: true,
        createdAt: true,
        branch: { select: { name: true } },
        user: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: "asc" },
    });

    // A batch's register is its own: September and October of one sitting keep
    // separate calendars, so a tutor takes the register for one batch at a time.
    // `?batch=` narrows to that batch; without it every batch comes back, each row
    // carrying its `batch` so the page can offer the picker.
    const wantedBatch = canonicalBatch(req.nextUrl.searchParams.get("batch"));
    const roster = students
      .filter((student) => belongsToLecturer(assignment, lecturer.id, student))
      .filter((student) => !wantedBatch || batchOfAdmission(student.admission) === wantedBatch);

    const classSessions = roster.length
      ? await prisma.liveClassSession.findMany({
          where: {
            lecturerId: lecturer.id,
            kind: "cohort",
            startedAt: { gte: date, lt: new Date(date.getTime() + 24 * 60 * 60_000) },
          },
          select: { id: true },
        })
      : [];
    const liveJoins = classSessions.length
      ? await prisma.liveClassInvite.findMany({
          where: {
            sessionId: { in: classSessions.map((classSession) => classSession.id) },
            studentId: { in: roster.map((student) => student.id) },
            status: "joined",
            joinedAt: { not: null },
          },
          select: { studentId: true, joinedAt: true, session: { select: { title: true } } },
          orderBy: { joinedAt: "asc" },
        })
      : [];
    const liveJoinByStudent = new Map(
      liveJoins.map((join) => [join.studentId, { joinedAt: join.joinedAt, title: join.session.title }]),
    );

    // Attendance is keyed on (studentId, date) — one mark per student per day,
    // whichever class recorded it — so today's state is read that way too.
    const marks = await prisma.attendance.findMany({
      where: { studentId: { in: roster.map((student) => student.id) }, date },
      select: { studentId: true, present: true, status: true },
    });
    const marked = new Map(marks.map((mark) => [mark.studentId, mark]));

    return NextResponse.json(
      roster.map((student) => {
        const mark = marked.get(student.id);
        return {
          id: student.id,
          name: student.user.name || student.user.email,
          email: student.user.email,
          studentCode: student.studentCode,
          level: student.level,
          sessionSlot: student.sessionSlot,
          // "September", or "" when the student has no batch on record.
          batch: batchOfAdmission(student.admission),
          branch: student.branch?.name || "N/A",
          // UNMARKED unless a tutor or admin recorded something. No default of
          // either kind: "present" by default wrote a mark nobody made, and
          // "absent" by default notified students who were never taught. The
          // register only saves rows the tutor explicitly set.
          present: mark ? mark.present : null,
          status: mark ? mark.status : null,
          alreadyMarked: Boolean(mark),
          liveJoinedAt: liveJoinByStudent.get(student.id)?.joinedAt?.toISOString() ?? null,
          liveSessionTitle: liveJoinByStudent.get(student.id)?.title ?? null,
          // Batch hasn't opened yet — nothing to mark.
          notStarted: !classesHaveBegun(student, date, startDayOverrides),
        };
      }),
    );
  } catch (error) {
    console.error("Attendance students GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
