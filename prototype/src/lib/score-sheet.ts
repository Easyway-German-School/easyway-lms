/**
 * The school's gradebook, exactly as it is written on paper:
 *
 *   Assignment /30   Writing · Reading · Speaking · Listening   (7.5 each)
 *   Mock test  /10
 *   Mock exam  /60   Writing · Reading · Speaking · Listening   (15 each)
 *
 * and the result report generated from it: Lesen, Hören, Schreiben, Sprechen,
 * each out of 25, total out of 100. Each report skill is that skill's
 * assignment mark + its mock exam mark + a quarter of the mock test.
 *
 * Pure and client-safe: the tutor's grid, the server, the on-screen report and
 * the PDF all compute from here, so they cannot disagree.
 */

import { PASS_MARK } from "@/lib/grading";

/** In the order the school writes the columns: W L S L. */
export const SHEET_SKILLS = ["writing", "reading", "speaking", "listening"] as const;
export type SheetSkill = (typeof SHEET_SKILLS)[number];

export const SKILL_LABELS: Record<SheetSkill, string> = {
  writing: "Writing",
  reading: "Reading",
  speaking: "Speaking",
  listening: "Listening",
};

export const ASSIGNMENT_FIELDS = {
  writing: "assignmentWriting",
  reading: "assignmentReading",
  speaking: "assignmentSpeaking",
  listening: "assignmentListening",
} as const;

export const EXAM_FIELDS = {
  writing: "examWriting",
  reading: "examReading",
  speaking: "examSpeaking",
  listening: "examListening",
} as const;

export const ASSIGNMENT_SKILL_MAX = 7.5;
export const MOCK_TEST_MAX = 10;
export const EXAM_SKILL_MAX = 15;
export const REPORT_SKILL_MAX = 25;

export type MarkField =
  | (typeof ASSIGNMENT_FIELDS)[SheetSkill]
  | "mockTest"
  | (typeof EXAM_FIELDS)[SheetSkill];

export const MARK_FIELDS: readonly MarkField[] = [
  ...SHEET_SKILLS.map((skill) => ASSIGNMENT_FIELDS[skill]),
  "mockTest",
  ...SHEET_SKILLS.map((skill) => EXAM_FIELDS[skill]),
];

export type Marks = Record<MarkField, number | null>;

export function isMarkField(value: unknown): value is MarkField {
  return typeof value === "string" && (MARK_FIELDS as readonly string[]).includes(value);
}

export function maxFor(field: MarkField): number {
  if (field === "mockTest") return MOCK_TEST_MAX;
  return field.startsWith("assignment") ? ASSIGNMENT_SKILL_MAX : EXAM_SKILL_MAX;
}

export function emptyMarks(): Marks {
  return Object.fromEntries(MARK_FIELDS.map((field) => [field, null])) as Marks;
}

export function readMarks(row: Partial<Record<MarkField, number | null>> | null | undefined): Marks {
  const marks = emptyMarks();
  if (row) for (const field of MARK_FIELDS) marks[field] = row[field] ?? null;
  return marks;
}

export type ParsedMark = { ok: true; value: number | null } | { ok: false; error: string };

/**
 * What a tutor typed into one cell. Blank is "not marked yet", which must stay
 * reachable and is not the same as zero. Half marks are allowed, and a comma is
 * accepted as the decimal point because that is how German writes it.
 */
export function parseMark(raw: unknown, field: MarkField): ParsedMark {
  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    return { ok: true, value: null };
  }
  const value = typeof raw === "number" ? raw : Number(String(raw).trim().replace(",", "."));
  const max = maxFor(field);
  if (!Number.isFinite(value) || value < 0 || value > max) {
    return { ok: false, error: `This mark must be between 0 and ${max}.` };
  }
  if (!Number.isInteger(value * 2)) {
    return { ok: false, error: "Use whole or half marks, like 6 or 6.5." };
  }
  return { ok: true, value };
}

function sumEntered(values: Array<number | null>): number | null {
  const entered = values.filter((value): value is number => value !== null);
  return entered.length ? entered.reduce((sum, value) => sum + value, 0) : null;
}

/** Assignment subtotal out of 30, over whatever has been entered so far. */
export function assignmentTotal(marks: Marks): number | null {
  return sumEntered(SHEET_SKILLS.map((skill) => marks[ASSIGNMENT_FIELDS[skill]]));
}

/** Mock exam subtotal out of 60, over whatever has been entered so far. */
export function examTotal(marks: Marks): number | null {
  return sumEntered(SHEET_SKILLS.map((skill) => marks[EXAM_FIELDS[skill]]));
}

export function missingCount(marks: Marks): number {
  return MARK_FIELDS.filter((field) => marks[field] === null).length;
}

/** The order the report prints them in. */
export const REPORT_ROWS: ReadonlyArray<{ skill: SheetSkill; label: string }> = [
  { skill: "reading", label: "LESEN" },
  { skill: "listening", label: "HÖREN" },
  { skill: "writing", label: "SCHREIBEN" },
  { skill: "speaking", label: "SPRECHEN" },
];

export type ReportScores = {
  skills: Record<SheetSkill, number>;
  total: number;
  passed: boolean;
};

/**
 * Whole-number report scores, or null until all nine marks are in.
 *
 * The total is the gradebook's own sum, rounded once. The four skills are then
 * rounded so that they ADD UP to that total (largest remainder first) — rounding
 * each on its own could print four numbers that do not sum to the figure under
 * them, or move a student across the pass mark.
 */
export function reportScores(marks: Marks): ReportScores | null {
  if (missingCount(marks) > 0) return null;
  const share = (marks.mockTest as number) / SHEET_SKILLS.length;
  const raw = REPORT_ROWS.map(({ skill }) => ({
    skill,
    value: (marks[ASSIGNMENT_FIELDS[skill]] as number) + (marks[EXAM_FIELDS[skill]] as number) + share,
  }));
  const total = Math.round(raw.reduce((sum, row) => sum + row.value, 0));
  const skills = Object.fromEntries(raw.map((row) => [row.skill, Math.floor(row.value)])) as Record<
    SheetSkill,
    number
  >;
  let spare = total - Object.values(skills).reduce((sum, value) => sum + value, 0);
  // Array.sort is stable, so ties go in the order the report prints.
  for (const row of [...raw].sort((a, b) => (b.value % 1) - (a.value % 1))) {
    if (spare <= 0) break;
    skills[row.skill] += 1;
    spare -= 1;
  }
  return { skills, total, passed: total >= PASS_MARK };
}

/** Everything printed on one result report. Frozen into the database on send. */
export type ResultReportData = ReportScores & {
  studentName: string;
  studentCode: string | null;
  level: string;
  /** yyyy-mm-dd, or null when the student has no batch on record. */
  courseStart: string | null;
  courseEnd: string | null;
};

/** "2026-01-12" → "12.01.2026" */
export function germanDate(value: string | null): string {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "";
}

export function coursePeriod(report: Pick<ResultReportData, "courseStart" | "courseEnd">): string {
  return [germanDate(report.courseStart), germanDate(report.courseEnd)].filter(Boolean).join("  -  ");
}

export function verdictFor(passed: boolean): string {
  return passed ? "Bestanden" : "Nicht bestanden";
}

/**
 * Where one student's sheet stands.
 *   empty       nothing entered
 *   incomplete  some marks still missing
 *   ready       all in, never sent
 *   sent        the student has exactly these numbers
 *   changed     marks edited since it was sent
 */
export type SheetStatus = "empty" | "incomplete" | "ready" | "sent" | "changed";

export function sheetStatus(marks: Marks, sent: ReportScores | null): SheetStatus {
  const now = reportScores(marks);
  if (sent) {
    if (!now) return "incomplete";
    const same = now.total === sent.total && SHEET_SKILLS.every((skill) => now.skills[skill] === sent.skills[skill]);
    return same ? "sent" : "changed";
  }
  if (now) return "ready";
  return missingCount(marks) === MARK_FIELDS.length ? "empty" : "incomplete";
}

/** One line of the gradebook, as the API hands it to the page. */
export type SheetRow = {
  studentId: string;
  name: string;
  studentCode: string | null;
  level: string;
  branch: string | null;
  batch: string | null;
  sessionSlot: string;
  courseStart: string | null;
  courseEnd: string | null;
  marks: Marks;
  sentAt: string | null;
  sent: ReportScores | null;
};
