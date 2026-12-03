/**
 * The one place a score becomes a verdict.
 *
 * The pass mark and the letter scale were inline in `/api/student/results`.
 * The certificate needs exactly the same rules — a student cannot be told
 * "passed" on the results page and handed a certificate that disagrees — so
 * both now read from here.
 */

export const PASS_MARK = 60;

/**
 * The kinds of coursework mark a Grade row can carry.
 *
 * The four skills are the spine of a language course and are what the tutor's
 * gradebook produces (see lib/score-sheet.ts). classwork / quiz / mock exam are
 * older kinds still found on existing rows.
 *
 * ONE list, ONE home. `lecturer-roster.ts` re-exports these rather than keeping
 * its own copy.
 */
export const REQUIRED_ASSESSMENT_TYPES = [
  "writing",
  "reading",
  "speaking",
  "listening",
] as const;

export const OPTIONAL_ASSESSMENT_TYPES = ["classwork", "quiz", "mock exam"] as const;

export const ASSESSMENT_TYPES = [
  ...REQUIRED_ASSESSMENT_TYPES,
  ...OPTIONAL_ASSESSMENT_TYPES,
] as const;

export type AssessmentType = (typeof ASSESSMENT_TYPES)[number];

export function isAssessmentType(value: unknown): value is AssessmentType {
  return typeof value === "string" && (ASSESSMENT_TYPES as readonly string[]).includes(value);
}

export function isRequiredAssessmentType(value: unknown): value is (typeof REQUIRED_ASSESSMENT_TYPES)[number] {
  return typeof value === "string" && (REQUIRED_ASSESSMENT_TYPES as readonly string[]).includes(value);
}

/**
 * A student's coursework average: a plain mean, nothing weighted.
 *
 * Pass ONE mark per type (the latest). Once a student has any of the four core
 * skills, ONLY those count: they are the school's official result, and the
 * average must equal the total printed on the result report. A student with no
 * skill marks yet is averaged over whatever they do have. Exam sittings are NOT
 * coursework and must be filtered out before calling this. Returns null when
 * there is nothing to average, so "not marked yet" never renders as a zero.
 */
export function courseworkAverage(
  marks: ReadonlyArray<{ type: string; score: number }>,
): number | null {
  const core = marks.filter((mark) => isRequiredAssessmentType(mark.type));
  const counted = core.length > 0 ? core : marks;
  if (counted.length === 0) return null;
  return Math.round(counted.reduce((sum, mark) => sum + mark.score, 0) / counted.length);
}

export function letterFor(score: number): string {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= PASS_MARK) return "D";
  return "F";
}

export function hasPassed(score: number | null | undefined): boolean {
  return typeof score === "number" && score >= PASS_MARK;
}

/**
 * The award band printed on a certificate.
 *
 * Tiering is deliberate: a single flat "Pass" gives a student who scored 88
 * nothing to show for it, and gives the student who scored 61 nothing to aim at
 * next level. The bands are the same ones the letter grades already imply, so
 * they cannot contradict the results page.
 */
export type Award = "distinction" | "merit" | "pass" | "participation";

export const AWARD_LABELS: Record<Award, string> = {
  distinction: "with Distinction",
  merit: "with Merit",
  pass: "Pass",
  participation: "Course Participation",
};

export function awardFor(score: number | null | undefined): Award {
  if (typeof score !== "number") return "participation";
  if (score >= 85) return "distinction";
  if (score >= 70) return "merit";
  if (score >= PASS_MARK) return "pass";
  return "participation";
}
