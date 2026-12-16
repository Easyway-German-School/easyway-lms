import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireCapability } from "@/lib/admin-roles";
import { letterFor, hasPassed, PASS_MARK } from "@/lib/grading";
import { CURRENT_SCORING_VERSION, emptyMarks, missingCount, reportScores } from "@/lib/score-sheet";
import { listSheetRows } from "@/lib/score-sheet-server";
import { resolveRoster } from "@/lib/lecturer-roster";

/**
 * The school-wide gradebook.
 *
 * The tutor gradebook shows one tutor their own class. Nothing showed the
 * office the marks across every class at once — so "which tutor is behind on
 * marking", "is anyone entering marks that look wrong", and "what is this
 * cohort actually scoring" were questions with no screen behind them. The
 * marking queue answers the same shape of question for handed-in assignments;
 * this answers it for the scores a tutor keys in by hand.
 *
 * Read-only: the office watches the book, it does not write in it. A mark is
 * the tutor's to enter and the tutor's to correct.
 *
 * Gated on `exams` — assessment oversight, the same capability as the marking
 * queue, not the front desk's `students`.
 */

export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await requireCapability("exams");
  if (!gate.ok) return gate.response;

  const lecturers = await prisma.lecturer.findMany({
    select: { id: true, userId: true, status: true, user: { select: { name: true, email: true } } },
  });

  const rosters = await Promise.all(
    lecturers.map(async (lecturer) => ({ lecturer, roster: await resolveRoster(lecturer.userId) })),
  );

  const allStudentIds = rosters.flatMap(({ roster }) =>
    roster.ok ? roster.students.map((student) => student.id) : [],
  );

  const rows = new Map((await listSheetRows([...new Set(allStudentIds)])).map((row) => [row.studentId, row]));
  const touched = await prisma.scoreSheet.findMany({
    where: { studentId: { in: allStudentIds } },
    orderBy: { updatedAt: "desc" },
    select: { studentId: true, updatedAt: true },
  });
  const lastEntryByStudent = new Map<string, string>();
  for (const sheet of touched) {
    if (!lastEntryByStudent.has(sheet.studentId)) {
      lastEntryByStudent.set(sheet.studentId, sheet.updatedAt.toISOString());
    }
  }

  const tutors = rosters
    .flatMap(({ lecturer, roster }) => {
      if (!roster.ok) return [];

      const students = roster.students.map((student) => {
        const row = rows.get(student.id);
        const marks = row?.marks ?? emptyMarks();
        const scoringVersion = row?.scoringVersion ?? CURRENT_SCORING_VERSION;
        const average = reportScores(marks, scoringVersion)?.total ?? null;
        return {
          id: student.id,
          name: student.name,
          studentCode: student.studentCode,
          level: student.level,
          sessionSlot: student.sessionSlot,
          average,
          letter: average === null ? null : letterFor(average),
          passing: average === null ? null : average >= PASS_MARK,
          owed: missingCount(marks, scoringVersion),
          lastEntryAt: lastEntryByStudent.get(student.id) ?? null,
        };
      });

      const graded = students.filter(
        (student): student is typeof student & { average: number } => student.average !== null,
      );

      return [
        {
          lecturerId: lecturer.id,
          name: lecturer.user.name || lecturer.user.email,
          email: lecturer.user.email,
          status: lecturer.status,
          studentCount: students.length,
          gradedCount: graded.length,
          owedTotal: students.reduce((sum, student) => sum + student.owed, 0),
          classAverage: graded.length
            ? Math.round(graded.reduce((sum, student) => sum + student.average, 0) / graded.length)
            : null,
          lastEntryAt: students.reduce<string | null>((latest, student) => {
            if (!student.lastEntryAt) return latest;
            return !latest || student.lastEntryAt > latest ? student.lastEntryAt : latest;
          }, null),
          students,
        },
      ];
    })
    .filter((tutor) => tutor.studentCount > 0)
    .sort((a, b) => b.owedTotal - a.owedTotal || a.name.localeCompare(b.name));

  // Exam sittings — the formal side of the gradebook. The tutor keys a whole
  // sitting in and releases it in one go, so "are the results in, and are they
  // released" is a per-sitting question the office had no screen for.
  const examRows = await prisma.exam.findMany({
    where: { grades: { some: {} } },
    orderBy: { examDate: "desc" },
    select: {
      id: true,
      name: true,
      level: true,
      examDate: true,
      examBody: true,
      resultsReleased: true,
      lecturer: { select: { user: { select: { name: true, email: true } } } },
      course: { select: { title: true } },
      grades: { select: { score: true } },
    },
  });

  const examSittings = examRows.map((exam) => {
    const scores = exam.grades.map((grade) => grade.score);
    return {
      id: exam.id,
      name: exam.name,
      level: exam.level,
      examBody: exam.examBody,
      examDate: exam.examDate.toISOString(),
      tutor: exam.lecturer?.user?.name || exam.lecturer?.user?.email || "Unassigned",
      course: exam.course?.title ?? null,
      resultsReleased: exam.resultsReleased,
      graded: scores.length,
      passed: scores.filter((score) => hasPassed(score)).length,
      average: scores.length
        ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)
        : null,
    };
  });

  return NextResponse.json({
    passMark: PASS_MARK,
    tutors,
    examSittings,
    totals: {
      tutors: tutors.length,
      students: tutors.reduce((sum, tutor) => sum + tutor.studentCount, 0),
      owed: tutors.reduce((sum, tutor) => sum + tutor.owedTotal, 0),
      unmarkedStudents: tutors.reduce(
        (sum, tutor) => sum + (tutor.studentCount - tutor.gradedCount),
        0,
      ),
    },
  });
}
