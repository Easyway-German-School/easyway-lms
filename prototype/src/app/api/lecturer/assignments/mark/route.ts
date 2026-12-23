import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { notify, KIND } from "@/lib/notify";
import { attributeTutorAction, tutorPhrase } from "@/lib/tutor-attribution";
import { recordSkillOutcome } from "@/lib/skill-mastery";
import { belongsToLecturer, readAssignment, studentWhereForLecturer } from "@/lib/lecturer-assignment";
import { recordIncident } from "@/lib/incidents";
import {
  parseQuestions,
  finaliseScore,
  type QuestionResult,
} from "@/lib/assignments";
import { gradeRewardXp } from "@/lib/gamification";

/**
 * The marking queue for written answers.
 *
 * GET  — papers waiting on a human, with the student's words and the tutor's
 *        own guidance note beside each question.
 * POST — award the outstanding marks and finalise the paper.
 *
 * A paper sits here with `score` null rather than part-marked, so nothing in
 * the portal, the transcript or a certificate can quote a provisional figure
 * as if it were the result.
 */

export const dynamic = "force-dynamic";

type LecturerStaffAuth =
  | { error: NextResponse }
  | { userId: string; lecturerId: string | null; isAdmin: boolean; tenantId: string | null };

async function requireStaff(): Promise<LecturerStaffAuth> {
  const session = await requireAuthSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, tenantId: true, lecturer: { select: { id: true } } },
  });
  const role = String(user?.role ?? "").toLowerCase();
  if (role !== "lecturer" && role !== "admin") {
    return { error: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
  }
  if (role === "lecturer" && !user?.lecturer?.id) {
    return { error: NextResponse.json({ error: "Tutor account is not linked to a lecturer profile" }, { status: 403 }) };
  }
  return {
    userId: user!.id,
    lecturerId: user?.lecturer?.id ?? null,
    isAdmin: role === "admin",
    tenantId: user?.tenantId ?? null,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireStaff();
  if ("error" in auth) return auth.error;

  const assignmentId = req.nextUrl.searchParams.get("assignmentId");
  // Set when the tutor arrived here from a "submission needs marking"
  // notification — jumps straight to that one paper instead of making them
  // scroll past every other student's to find it.
  const submissionId = req.nextUrl.searchParams.get("submissionId");

  /**
   * Scoped to the tutor's own students AND the tutor's own assignments.
   *
   * This used to return every paper awaiting marking across the WHOLE school —
   * a tutor with six students had to scroll past everyone else's to find
   * theirs. `studentWhereForLecturer` is the same roster definition every
   * other tutor screen (register, gradebook, live class) already trusts, so
   * "my students" means the same thing here as everywhere else.
   * Admins (no lecturerId) keep the unrestricted view — they mark for the
   * whole school, not one class.
   *
   * The student filter alone is not enough: a student who gets promoted and
   * handed to a new tutor carries their OLD tutor's unmarked backlog with
   * them — the new tutor now matches the roster check, but the assignment is
   * somebody else's class content, set before the handover and not theirs to
   * grade. The queue is a tutor's own marking work, not whatever is still
   * outstanding for whoever currently teaches the student, so it is also
   * scoped to assignments THIS tutor wrote, plus any admin-set assignment
   * (`lecturerId` null) that has no single owner to begin with.
   */
  let lecturerAssignment: ReturnType<typeof readAssignment> | null = null;
  let studentWhere: Record<string, unknown> | null = null;
  if (!auth.isAdmin && auth.lecturerId) {
    const lecturer = await prisma.lecturer.findUnique({
      where: { id: auth.lecturerId },
      select: {
        id: true,
        branchId: true,
        level: true,
        sessionSlot: true,
        branchIds: true,
        levels: true,
        sessionSlots: true,
        assignmentGroups: true,
        classTypes: true,
        batches: true,
        pathways: true,
      },
    });
    lecturerAssignment = lecturer ? readAssignment(lecturer) : null;
    studentWhere = lecturerAssignment ? studentWhereForLecturer(lecturerAssignment, auth.lecturerId) : null;
    // A tutor with no class and no named students has nobody to mark for —
    // returning everyone else's papers would be worse than returning none.
    if (!studentWhere) return NextResponse.json({ submissions: [] });
  } else if (!auth.isAdmin) {
    return NextResponse.json({ submissions: [] });
  }

  const pending = await prisma.assignmentSubmission.findMany({
    where: {
      submittedAt: { not: null },
      needsReview: true,
      ...(submissionId ? { id: submissionId } : {}),
      ...(assignmentId ? { assignmentId } : {}),
      ...(studentWhere ? { student: { ...studentWhere, status: "active" } } : {}),
      ...(!auth.isAdmin ? { assignment: { OR: [{ lecturerId: auth.lecturerId }, { lecturerId: null }] } } : {}),
    },
    orderBy: { submittedAt: "asc" },
    include: {
      student: {
        select: {
          id: true,
          studentCode: true,
          level: true,
          branchId: true,
          sessionSlot: true,
          signupSet: true,
          admission: true,
          tutorId: true,
          classType: true,
          coTutors: { select: { lecturerId: true } },
          user: { select: { name: true } },
        },
      },
      assignment: { select: { id: true, title: true, type: true, questions: true, level: true } },
    },
  });

  return NextResponse.json({
    submissions: pending
      .filter(
        (submission) =>
          auth.isAdmin ||
          Boolean(
            lecturerAssignment &&
              belongsToLecturer(lecturerAssignment, auth.lecturerId, submission.student),
          ),
      )
      .map((submission) => {
      const isQuiz = submission.assignment.type === "quiz";
      const questions = isQuiz ? parseQuestions(submission.assignment.questions) : [];
      const answers = Array.isArray(submission.answers) ? submission.answers : [];
      const auto = (submission.questionScores ?? []) as unknown as QuestionResult[];

      return {
        id: submission.id,
        submittedAt: submission.submittedAt,
        student: {
          name: submission.student.user?.name ?? null,
          studentCode: submission.student.studentCode,
          level: submission.student.level,
        },
        assignment: { id: submission.assignment.id, title: submission.assignment.title, type: submission.assignment.type },
        // Only the questions that actually need a human. The auto-marked ones
        // are already settled and would just be noise in a marking queue.
        // Empty for a document — it has no questions at all, see `document`.
        toMark: questions
          .map((question, index) => ({ question, index }))
          .filter(({ question }) => question.type === "paragraph")
          .map(({ question, index }) => ({
            index,
            prompt: question.prompt,
            points: question.points,
            guidance: question.type === "paragraph" ? question.guidance ?? null : null,
            answer: typeof answers[index] === "string" ? (answers[index] as string) : "",
          })),
        autoEarned: auto.reduce((sum, entry) => sum + (entry?.earned ?? 0), 0),
        // A document has no questions to walk — what the tutor has to read is
        // the whole handed-in thing: the written text and/or the attached file.
        document: isQuiz
          ? null
          : { text: submission.text, filePath: submission.filePath, fileName: submission.fileName },
      };
      }),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireStaff();
  if ("error" in auth) return auth.error;

  try {
    const { submissionId, marks, feedback, score } = await req.json();
    if (!submissionId) {
      return NextResponse.json({ error: "submissionId is required" }, { status: 400 });
    }

    const submission = await prisma.assignmentSubmission.findUnique({
      where: { id: String(submissionId) },
      include: {
        student: {
          select: {
            id: true,
            branchId: true,
            level: true,
            sessionSlot: true,
            signupSet: true,
            admission: true,
            tutorId: true,
            classType: true,
            coTutors: { select: { lecturerId: true } },
          },
        },
        assignment: { select: { id: true, questions: true, type: true } },
      },
    });

    if (!submission) {
      return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    }
    if (!auth.isAdmin) {
      const lecturer = auth.lecturerId
        ? await prisma.lecturer.findUnique({
            where: { id: auth.lecturerId },
            select: {
              id: true,
              branchId: true,
              level: true,
              sessionSlot: true,
              branchIds: true,
              levels: true,
              sessionSlots: true,
              assignmentGroups: true,
              classTypes: true,
              batches: true,
              pathways: true,
            },
          })
        : null;
      const scope = lecturer ? readAssignment(lecturer) : null;
      const studentWhere = scope ? studentWhereForLecturer(scope, auth.lecturerId) : null;
      const studentInRoster =
        studentWhere &&
        (await prisma.student.findFirst({
          where: { id: submission.student.id, status: "active", ...studentWhere } as any,
          select: { id: true },
        }));

      if (!scope || !studentInRoster || !belongsToLecturer(scope, auth.lecturerId, submission.student)) {
        await recordIncident({
          kind: "drift",
          source: "invariant",
          route: "/api/lecturer/assignments/mark",
          method: "POST",
          severity: "high",
          message: "Tutor tried to mark a submission outside their assigned student roster",
          userId: auth.userId,
          tenantId: auth.tenantId,
          context: {
            lecturerId: auth.lecturerId,
            assignmentId: submission.assignment.id,
            submissionId: submission.id,
            studentId: submission.student.id,
          },
        });
        return NextResponse.json({ error: "Submission not found" }, { status: 404 });
      }
    }
    if (!submission.needsReview) {
      return NextResponse.json(
        { error: "This paper has already been marked." },
        { status: 409 },
      );
    }

    const isQuiz = submission.assignment.type === "quiz";

    let finalScore: number;
    let finalFeedback: string;
    let questionScoresUpdate: object[] | undefined;

    if (isQuiz) {
      const questions = parseQuestions(submission.assignment.questions);
      const auto = (submission.questionScores ?? []) as unknown as QuestionResult[];

      // finaliseScore clamps each mark to what its question is worth, so a
      // mistyped 100 in a box worth 10 cannot invent marks.
      const final = finaliseScore(questions, auto, marks);
      finalScore = final.score;

      // Fold the awarded marks back into the per-question record, so the
      // paper can be re-read later as a whole rather than as auto marks plus
      // a total.
      questionScoresUpdate = questions.map((question, index) => {
        if (question.type !== "paragraph") return auto[index] ?? null;
        const raw = Number(Array.isArray(marks) ? marks[index] : 0);
        const earned = Number.isFinite(raw) ? Math.max(0, Math.min(raw, question.points)) : 0;
        return { earned, possible: question.points, correct: earned === question.points, needsReview: false };
      }) as unknown as object[];

      finalFeedback =
        typeof feedback === "string" && feedback.trim()
          ? feedback.trim()
          : `${final.earned} of ${final.possible} marks.`;
    } else {
      // A document has no questions to weigh a score against, so the tutor
      // gives one holistic mark out of 100 — same scale as everything else on
      // the transcript (see Grade.score).
      const raw = Number(score);
      finalScore = Number.isFinite(raw) ? Math.max(0, Math.min(Math.round(raw), 100)) : 0;
      finalFeedback = typeof feedback === "string" && feedback.trim() ? feedback.trim() : `${finalScore} / 100.`;
    }

    // Keep the finalized paper and transcript grade in one commit: the grade
    // is also the source of the student's XP reward.
    const updated = await prisma.$transaction(async (tx) => {
      const marked = await tx.assignmentSubmission.update({
        where: { id: submission.id },
        data: {
          score: finalScore,
          ...(questionScoresUpdate ? { questionScores: questionScoresUpdate } : {}),
          needsReview: false,
          markedById: auth.userId,
          markedAt: new Date(),
          feedback: finalFeedback,
        },
      });

      await prisma.grade.create({
        data: {
          studentId: submission.studentId,
          type: isQuiz ? "quiz" : "assignment",
          score: finalScore,
          feedback: marked.feedback,
          lecturerId: auth.lecturerId,
        },
      });
      return marked;
    });

    if (isQuiz) {
      void recordSkillOutcome({ studentId: submission.studentId, skill: "grammar", score: finalScore });
    }

    // The one grading path that used to leave the student finding out by
    // opening the page and checking — see gradebook/route.ts and
    // grades/roster/route.ts, which already do this on every score change.
    const attribution = await attributeTutorAction(submission.studentId, auth.lecturerId);
    await notify({
      to: { studentIds: [submission.studentId] },
      kind: KIND.resultPublished,
      severity: "info",
      title: "Your submission has been marked",
      message: `${tutorPhrase(attribution)} finished marking your work. Open Assignments to see what they said.`,
      link: `/assignment?result=${submission.id}`,
      dedupeKey: `submission-marked:${submission.id}`,
      push: true,
    }).catch((error) => console.error("Marking notification failed", error));

    return NextResponse.json({ score: finalScore, xpAwarded: gradeRewardXp(finalScore) });
  } catch (error) {
    console.error("Marking failed:", error);
    return NextResponse.json({ error: "Unable to save the marks" }, { status: 500 });
  }
}
