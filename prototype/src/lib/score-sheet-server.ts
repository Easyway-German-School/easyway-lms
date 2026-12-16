import { prisma } from "@/lib/prisma";
import { awardFor, hasPassed, letterFor } from "@/lib/grading";
import { batchFromAdmission } from "@/lib/batch";
import { courseWindow } from "@/lib/certificates";
import { KIND, notify } from "@/lib/notify";
import {
  CURRENT_SCORING_VERSION,
  isMarkField,
  markFieldsFor,
  parseMark,
  readMarks,
  reportScores,
  sheetStatus,
  SHEET_SKILLS,
  REPORT_SKILL_MAX,
  type ReportScores,
  type ResultReportData,
  type ScoringVersion,
  type SheetRow,
} from "@/lib/score-sheet";

/**
 * Reading and writing the gradebook, and sending result reports.
 *
 * AUTHORISATION IS THE CALLER'S JOB. Every function here takes student ids that
 * the route has already narrowed to the caller's own reach (a tutor's roster,
 * or an admin's branches). Nothing here widens that.
 */

const STUDENT_SELECT = {
  id: true,
  level: true,
  sessionSlot: true,
  studentCode: true,
  admission: true,
  createdAt: true,
  tenantId: true,
  user: { select: { name: true, email: true } },
  branch: { select: { name: true } },
  scoreSheets: true,
} as const;

type StudentWithSheets = NonNullable<Awaited<ReturnType<typeof findStudents>>>[number];

function findStudents(ids: string[]) {
  return prisma.student.findMany({ where: { id: { in: ids } }, select: STUDENT_SELECT });
}

function dayKey(date: Date | null): string | null {
  if (!date) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function readReport(value: unknown): ResultReportData | null {
  if (!value || typeof value !== "object") return null;
  const report = value as Partial<ResultReportData>;
  if (typeof report.total !== "number" || !report.skills) return null;
  return report as ResultReportData;
}

function currentSheet(student: StudentWithSheets) {
  const level = student.level.toUpperCase();
  return student.scoreSheets.find((sheet) => sheet.level === level) ?? null;
}

function toRow(student: StudentWithSheets): SheetRow {
  const sheet = currentSheet(student);
  const batch = batchFromAdmission(student.admission);
  const window = courseWindow(batch, new Date(), student.createdAt, student.sessionSlot);
  const sent = sheet?.reportSentAt ? readReport(sheet.report) : null;
  // A row not created yet is unambiguously new, so it is new-scheme. One
  // already on the books keeps whatever it was created under.
  const scoringVersion = (sheet?.scoringVersion as ScoringVersion | undefined) ?? CURRENT_SCORING_VERSION;
  return {
    studentId: student.id,
    name: student.user?.name || student.user?.email || "Unnamed student",
    studentCode: student.studentCode,
    level: student.level.toUpperCase(),
    branch: student.branch?.name ?? null,
    batch,
    sessionSlot: student.sessionSlot,
    courseStart: sent?.courseStart ?? dayKey(window.start),
    courseEnd: sent?.courseEnd ?? dayKey(window.end),
    scoringVersion,
    marks: readMarks(sheet),
    sentAt: sheet?.reportSentAt?.toISOString() ?? null,
    sent: sent
      ? { skills: sent.skills, total: sent.total, passed: sent.passed, scoringVersion: sent.scoringVersion, raw: sent.raw }
      : null,
  };
}

export async function listSheetRows(studentIds: string[]): Promise<SheetRow[]> {
  if (studentIds.length === 0) return [];
  const students = await findStudents(studentIds);
  return students.map(toRow).sort((a, b) => a.name.localeCompare(b.name));
}

export type SaveResult = { ok: true; row: SheetRow } | { ok: false; status: number; error: string };

/** Write one cell. A blank clears it. */
export async function saveMark(input: {
  studentId: string;
  field: unknown;
  value: unknown;
  lecturerId: string;
}): Promise<SaveResult> {
  if (!isMarkField(input.field)) return { ok: false, status: 400, error: "Unknown column." };

  const student = await prisma.student.findUnique({
    where: { id: input.studentId },
    select: { id: true, level: true, tenantId: true },
  });
  if (!student) return { ok: false, status: 404, error: "Student not found." };

  const level = student.level.toUpperCase();
  const existing = await prisma.scoreSheet.findUnique({
    where: { studentId_level: { studentId: student.id, level } },
    select: { scoringVersion: true },
  });
  const scoringVersion = (existing?.scoringVersion as ScoringVersion | undefined) ?? CURRENT_SCORING_VERSION;
  if (!markFieldsFor(scoringVersion).includes(input.field)) {
    return { ok: false, status: 400, error: "That column does not belong to this sheet's scoring scheme." };
  }

  const parsed = parseMark(input.value, input.field, scoringVersion);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };

  const data = { [input.field]: parsed.value, lecturerId: input.lecturerId };
  const write = () =>
    prisma.scoreSheet.upsert({
      where: { studentId_level: { studentId: student.id, level } },
      update: data,
      create: { studentId: student.id, level, tenantId: student.tenantId, scoringVersion: CURRENT_SCORING_VERSION, ...data },
    });

  try {
    await write();
  } catch (error) {
    // Two cells of a brand-new row saved at the same moment both try to create
    // it. The loser simply writes again, now as an update.
    if ((error as { code?: string }).code !== "P2002") throw error;
    await write();
  }

  const [row] = await listSheetRows([student.id]);
  return { ok: true, row };
}

export type CourseDates = { courseStart?: string | null; courseEnd?: string | null };

function reportFrom(row: SheetRow, scores: ReportScores, dates: CourseDates): ResultReportData {
  return {
    ...scores,
    studentName: row.name,
    studentCode: row.studentCode,
    level: row.level,
    courseStart: dates.courseStart || row.courseStart,
    courseEnd: dates.courseEnd || row.courseEnd,
  };
}

/** Accept only a plain yyyy-mm-dd from a request body. */
export function readCourseDates(body: unknown): CourseDates {
  const source = (body ?? {}) as Record<string, unknown>;
  const date = (value: unknown) =>
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  return { courseStart: date(source.courseStart), courseEnd: date(source.courseEnd) };
}

export function readStudentIds(body: unknown): string[] {
  const ids = (body as { studentIds?: unknown } | null)?.studentIds;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
}

/**
 * The reports for these students, computed from the marks as they stand now.
 * What staff preview and download. Incomplete sheets are left out and named.
 */
export async function buildReports(
  studentIds: string[],
  dates: CourseDates = {},
): Promise<{ reports: ResultReportData[]; skipped: string[] }> {
  const rows = await listSheetRows(studentIds);
  const reports: ResultReportData[] = [];
  const skipped: string[] = [];
  for (const row of rows) {
    const scores = reportScores(row.marks, row.scoringVersion);
    if (scores) reports.push(reportFrom(row, scores, dates));
    else skipped.push(row.name);
  }
  return { reports, skipped };
}

/** Marks the Grade rows this module owns, so a re-send replaces rather than stacks. */
const gradeMarker = (sheetId: string) => `result-report:${sheetId}`;

/**
 * Put one report in the student's hand.
 *
 * Beyond freezing the document, the four skills are copied into Grade rows (as
 * percentages) so the results page, the certificate, promotions and the parent
 * portal all read the same figures without knowing this table exists.
 */
async function publishOne(row: SheetRow, report: ResultReportData, senderUserId: string): Promise<string> {
  const sheet = await prisma.scoreSheet.findUnique({
    where: { studentId_level: { studentId: row.studentId, level: row.level } },
    select: { id: true, lecturerId: true, tenantId: true },
  });
  if (!sheet) throw new Error("Score sheet disappeared");

  const marker = gradeMarker(sheet.id);
  const percent = 100 / REPORT_SKILL_MAX;

  await prisma.$transaction([
    prisma.scoreSheet.update({
      where: { id: sheet.id },
      data: { report, reportSentAt: new Date(), reportSentById: senderUserId, reportSeenAt: null },
    }),
    prisma.grade.deleteMany({ where: { studentId: row.studentId, examId: null, content: marker } }),
    prisma.grade.createMany({
      data: SHEET_SKILLS.map((skill) => {
        const score = report.skills[skill] * percent;
        return {
          studentId: row.studentId,
          type: skill,
          score,
          grade: letterFor(score),
          content: marker,
          submissionMode: "physical",
          lecturerId: sheet.lecturerId,
          tenantId: sheet.tenantId,
        };
      }),
    }),
    // A certificate issued before the results were in would otherwise go on
    // contradicting the report it sits next to.
    prisma.certificate.updateMany({
      where: { studentId: row.studentId, level: row.level, revokedAt: null },
      data: {
        averageScore: report.total,
        passed: hasPassed(report.total),
        kind: hasPassed(report.total) ? "achievement" : "completion",
        award: awardFor(report.total),
      },
    }),
  ]);

  return sheet.id;
}

async function tellFamily(row: SheetRow, sheetId: string) {
  await notify({
    to: { studentIds: [row.studentId] },
    kind: KIND.resultPublished,
    severity: "success",
    title: `Your ${row.level} result is ready`,
    message: "Becca has your result report. Open it to view and download your PDF.",
    link: `/results/report/${sheetId}`,
    push: true,
  }).catch((error) => console.error("Result report notification failed", error));

  await notify({
    to: { parentsOfStudentIds: [row.studentId] },
    kind: KIND.resultPublished,
    severity: "info",
    title: `${row.level} result is ready`,
    message: `${row.name}'s ${row.level} result report has been sent to their portal.`,
    link: "/parent",
    push: true,
  }).catch((error) => console.error("Result report parent notification failed", error));
}

export type SendSummary = {
  sent: number;
  /** Students with marks still missing. */
  incomplete: string[];
  /** Already holding exactly these numbers. */
  unchanged: number;
  failed: string[];
};

export async function sendReports(input: {
  studentIds: string[];
  senderUserId: string;
  dates?: CourseDates;
  /** Send again even to students who already hold these exact numbers. */
  resend?: boolean;
}): Promise<SendSummary> {
  const rows = await listSheetRows(input.studentIds);
  const summary: SendSummary = { sent: 0, incomplete: [], unchanged: 0, failed: [] };

  const queue: Array<{ row: SheetRow; report: ResultReportData }> = [];
  for (const row of rows) {
    const scores = reportScores(row.marks, row.scoringVersion);
    if (!scores) summary.incomplete.push(row.name);
    else if (!input.resend && sheetStatus(row.marks, row.scoringVersion, row.sent) === "sent") summary.unchanged += 1;
    else queue.push({ row, report: reportFrom(row, scores, input.dates ?? {}) });
  }

  // In small batches: a whole level at once would exhaust the database pool.
  const BATCH = 5;
  for (let i = 0; i < queue.length; i += BATCH) {
    await Promise.all(
      queue.slice(i, i + BATCH).map(async ({ row, report }) => {
        try {
          const sheetId = await publishOne(row, report, input.senderUserId);
          summary.sent += 1;
          await tellFamily(row, sheetId);
        } catch (error) {
          console.error(`Could not send the result report for student ${row.studentId}`, error);
          summary.failed.push(row.name);
        }
      }),
    );
  }

  return summary;
}
