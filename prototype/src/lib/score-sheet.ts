/**
 * The school's gradebook, exactly as it is written on paper.
 *
 * Two schemes, by `scoringVersion` on the `ScoreSheet` row:
 *
 *   v1 (frozen, historical — every row that existed before 2026-12-16):
 *     Assignment /30   Writing · Reading · Speaking · Listening   (7.5 each)
 *     Mock test  /10
 *     Mock exam  /60   Writing · Reading · Speaking · Listening   (15 each)
 *     Report: Lesen, Hören, Schreiben, Sprechen, each /25, total /100.
 *
 *   v2 (every row created from 2026-12-16 on):
 *     Test  /40   per skill
 *     Exam  /60   per skill
 *     Report: each skill /100 (Test + Exam), grand total /400.
 *
 * `ReportScores.skills`/`total` stay on the SAME 0–100 scale for both
 * versions — PASS_MARK, certificates, and every grade average in the app
 * already compare against that scale (see src/lib/certificates.ts reading
 * `report.total` straight off a sent ScoreSheet). A v2 report additionally
 * carries `raw`: the literal per-skill /100 and grand /400 figures the result
 * report PDF prints, which is cosmetic only and never fed back into pass/fail.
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

export type ScoringVersion = 1 | 2;
export const CURRENT_SCORING_VERSION: ScoringVersion = 2;

export function isScoringVersion(value: unknown): value is ScoringVersion {
  return value === 1 || value === 2;
}

/** v1 only. */
export const ASSIGNMENT_FIELDS = {
  writing: "assignmentWriting",
  reading: "assignmentReading",
  speaking: "assignmentSpeaking",
  listening: "assignmentListening",
} as const;

/** v2 only. */
export const TEST_FIELDS = {
  writing: "testWriting",
  reading: "testReading",
  speaking: "testSpeaking",
  listening: "testListening",
} as const;

/** Both versions — same columns, a different cap (see maxFor). */
export const EXAM_FIELDS = {
  writing: "examWriting",
  reading: "examReading",
  speaking: "examSpeaking",
  listening: "examListening",
} as const;

export const ASSIGNMENT_SKILL_MAX = 7.5;
export const MOCK_TEST_MAX = 10;
export const EXAM_SKILL_MAX_V1 = 15;
export const EXAM_SKILL_MAX_V2 = 60;
export const TEST_SKILL_MAX = 40;
/** The v1 report's per-skill cap. v2's is 100 — see REPORT_SKILL_MAX_FOR. */
export const REPORT_SKILL_MAX = 25;
export const REPORT_SKILL_MAX_V2 = 100;

export function reportSkillMaxFor(version: ScoringVersion): number {
  return version === 2 ? REPORT_SKILL_MAX_V2 : REPORT_SKILL_MAX;
}

export type MarkField =
  | (typeof ASSIGNMENT_FIELDS)[SheetSkill]
  | "mockTest"
  | (typeof TEST_FIELDS)[SheetSkill]
  | (typeof EXAM_FIELDS)[SheetSkill];

/** v1's nine fields, in entry order. */
export const MARK_FIELDS_V1: readonly MarkField[] = [
  ...SHEET_SKILLS.map((skill) => ASSIGNMENT_FIELDS[skill]),
  "mockTest",
  ...SHEET_SKILLS.map((skill) => EXAM_FIELDS[skill]),
];

/** v2's eight fields, in entry order: every skill's Test then its Exam. */
export const MARK_FIELDS_V2: readonly MarkField[] = SHEET_SKILLS.flatMap((skill) => [
  TEST_FIELDS[skill],
  EXAM_FIELDS[skill],
]);

export function markFieldsFor(version: ScoringVersion): readonly MarkField[] {
  return version === 2 ? MARK_FIELDS_V2 : MARK_FIELDS_V1;
}

/** Every field either version ever writes — for reading a row off the DB. */
export const MARK_FIELDS: readonly MarkField[] = [
  ...new Set([...MARK_FIELDS_V1, ...MARK_FIELDS_V2]),
];

export type Marks = Record<MarkField, number | null>;

export function isMarkField(value: unknown): value is MarkField {
  return typeof value === "string" && (MARK_FIELDS as readonly string[]).includes(value);
}

export function maxFor(field: MarkField, version: ScoringVersion): number {
  if (field === "mockTest") return MOCK_TEST_MAX;
  if (field.startsWith("test")) return TEST_SKILL_MAX;
  if (field.startsWith("assignment")) return ASSIGNMENT_SKILL_MAX;
  return version === 2 ? EXAM_SKILL_MAX_V2 : EXAM_SKILL_MAX_V1;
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
export function parseMark(raw: unknown, field: MarkField, version: ScoringVersion): ParsedMark {
  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    return { ok: true, value: null };
  }
  const value = typeof raw === "number" ? raw : Number(String(raw).trim().replace(",", "."));
  const max = maxFor(field, version);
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

/** v1 only: assignment subtotal out of 30, over whatever has been entered so far. */
export function assignmentTotal(marks: Marks): number | null {
  return sumEntered(SHEET_SKILLS.map((skill) => marks[ASSIGNMENT_FIELDS[skill]]));
}

/** v2 only: test subtotal out of 160 (40 x 4 skills), over whatever is entered. */
export function testTotal(marks: Marks): number | null {
  return sumEntered(SHEET_SKILLS.map((skill) => marks[TEST_FIELDS[skill]]));
}

/** Exam subtotal — out of 60 under v1, out of 240 (60 x 4) under v2. */
export function examTotal(marks: Marks): number | null {
  return sumEntered(SHEET_SKILLS.map((skill) => marks[EXAM_FIELDS[skill]]));
}

export function missingCount(marks: Marks, version: ScoringVersion): number {
  return markFieldsFor(version).filter((field) => marks[field] === null).length;
}

/** The order the report prints them in. */
export const REPORT_ROWS: ReadonlyArray<{ skill: SheetSkill; label: string }> = [
  { skill: "reading", label: "LESEN" },
  { skill: "listening", label: "HÖREN" },
  { skill: "writing", label: "SCHREIBEN" },
  { skill: "speaking", label: "SPRECHEN" },
];

export type ReportScores = {
  /** Always 0–100 per skill, whichever version marked it — see the file comment. */
  skills: Record<SheetSkill, number>;
  /** Always 0–100 — the figure PASS_MARK, certificates and grade averages compare against. */
  total: number;
  passed: boolean;
  scoringVersion: ScoringVersion;
  /** v2 only: the literal figures the result report prints — each skill /100, grand total /400. */
  raw?: { skills: Record<SheetSkill, number>; total: number; maxTotal: number };
};

/**
 * Whole-number report scores, or null until every mark for this version is in.
 *
 * The total is the gradebook's own sum, rounded once. The four skills are then
 * rounded so that they ADD UP to that total (largest remainder first) — rounding
 * each on its own could print four numbers that do not sum to the figure under
 * them, or move a student across the pass mark. v2 has no shared component to
 * split (unlike v1's mock test), but the same remainder rule still keeps its
 * raw, as-printed figures internally consistent.
 */
export function reportScores(marks: Marks, version: ScoringVersion = 1): ReportScores | null {
  if (missingCount(marks, version) > 0) return null;

  if (version === 2) {
    const raw = REPORT_ROWS.map(({ skill }) => ({
      skill,
      value: (marks[TEST_FIELDS[skill]] as number) + (marks[EXAM_FIELDS[skill]] as number),
    }));
    const maxTotal = REPORT_SKILL_MAX_V2 * REPORT_ROWS.length;
    // The figures the result report actually prints — a skill's own /100 and
    // the /400 grand total — kept internally consistent the same way v1's
    // printed skills are: whole numbers that add up to the whole printed below
    // them.
    const rawTotal = Math.round(raw.reduce((sum, row) => sum + row.value, 0));
    const rawSkills = distributeToWhole(raw, rawTotal);
    // Scaled down to the 0-100 scale PASS_MARK, certificates and every other
    // grade average already compare against (see the file comment) — not
    // printed anywhere, so it does not need the same sum-exactly-to-total care.
    const total = Math.round((rawTotal / maxTotal) * 100);
    const skills = Object.fromEntries(
      REPORT_ROWS.map(({ skill }) => [skill, Math.round((rawSkills[skill] / REPORT_SKILL_MAX_V2) * 25)]),
    ) as Record<SheetSkill, number>;
    return {
      skills,
      total,
      passed: total >= PASS_MARK,
      scoringVersion: 2,
      raw: { skills: rawSkills, total: rawTotal, maxTotal },
    };
  }

  const share = (marks.mockTest as number) / SHEET_SKILLS.length;
  const raw = REPORT_ROWS.map(({ skill }) => ({
    skill,
    value: (marks[ASSIGNMENT_FIELDS[skill]] as number) + (marks[EXAM_FIELDS[skill]] as number) + share,
  }));
  const total = Math.round(raw.reduce((sum, row) => sum + row.value, 0));
  const skills = distributeToWhole(raw, total);
  return { skills, total, passed: total >= PASS_MARK, scoringVersion: 1 };
}

/**
 * Floor every value, then hand out the rounding remainder one point at a time,
 * largest fractional part first, until the floored values sum to `total`.
 * Array.sort is stable, so ties go in the order the report prints.
 */
function distributeToWhole(raw: ReadonlyArray<{ skill: SheetSkill; value: number }>, total: number): Record<SheetSkill, number> {
  const skills = Object.fromEntries(raw.map((row) => [row.skill, Math.floor(row.value)])) as Record<SheetSkill, number>;
  let spare = total - Object.values(skills).reduce((sum, value) => sum + value, 0);
  for (const row of [...raw].sort((a, b) => (b.value % 1) - (a.value % 1))) {
    if (spare <= 0) break;
    skills[row.skill] += 1;
    spare -= 1;
  }
  return skills;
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

export function sheetStatus(marks: Marks, version: ScoringVersion, sent: ReportScores | null): SheetStatus {
  const now = reportScores(marks, version);
  if (sent) {
    if (!now) return "incomplete";
    const same = now.total === sent.total && SHEET_SKILLS.every((skill) => now.skills[skill] === sent.skills[skill]);
    return same ? "sent" : "changed";
  }
  if (now) return "ready";
  return missingCount(marks, version) === markFieldsFor(version).length ? "empty" : "incomplete";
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
  scoringVersion: ScoringVersion;
  marks: Marks;
  sentAt: string | null;
  sent: ReportScores | null;
};
