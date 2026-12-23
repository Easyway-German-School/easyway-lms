import { prisma } from "@/lib/prisma";
import { batchOfAdmission } from "@/lib/class-batch";
import type { TimeSlot } from "@/lib/class-times";
import type { ClosedSignupSlot } from "@/lib/signup-availability";
import {
  BATCH_SPLIT_OVERRIDES_KEY,
  BRANCH_SPLIT_DEFAULTS_KEY,
  isCohortFull,
  isSignupSet,
  isSplittingEnabledFor,
  nextAvailableSet,
  parseBatchSplitOverrides,
  parseBranchSplitDefaults,
  type BatchSplitOverride,
  type BranchSplitDefaults,
  type CohortSelection,
  type SetCounts,
  type SignupSet,
} from "@/lib/batch-splitting";

export async function readBranchSplitDefaults(tenantId: string): Promise<BranchSplitDefaults> {
  const row = await prisma.schoolSetting.findUnique({
    where: { tenantId_key: { tenantId, key: BRANCH_SPLIT_DEFAULTS_KEY } },
  });
  return parseBranchSplitDefaults(row?.value);
}

export async function writeBranchSplitDefaults(tenantId: string, defaults: BranchSplitDefaults): Promise<void> {
  await prisma.schoolSetting.upsert({
    where: { tenantId_key: { tenantId, key: BRANCH_SPLIT_DEFAULTS_KEY } },
    update: { value: defaults },
    create: { tenantId, key: BRANCH_SPLIT_DEFAULTS_KEY, value: defaults },
  });
}

export async function readBatchSplitOverrides(tenantId: string): Promise<BatchSplitOverride[]> {
  const row = await prisma.schoolSetting.findUnique({
    where: { tenantId_key: { tenantId, key: BATCH_SPLIT_OVERRIDES_KEY } },
  });
  return parseBatchSplitOverrides(row?.value);
}

export async function writeBatchSplitOverrides(tenantId: string, overrides: BatchSplitOverride[]): Promise<void> {
  await prisma.schoolSetting.upsert({
    where: { tenantId_key: { tenantId, key: BATCH_SPLIT_OVERRIDES_KEY } },
    update: { value: overrides },
    create: { tenantId, key: BATCH_SPLIT_OVERRIDES_KEY, value: overrides },
  });
}

/** Batch year lives beside the batch month in the admission JSON — see the signup route's normalizedAdmission. */
function admissionBatchYear(admission: unknown): number | null {
  if (!admission || typeof admission !== "object") return null;
  const year = Number((admission as Record<string, unknown>).batchYear);
  return Number.isInteger(year) ? year : null;
}

/**
 * How many active group students this exact cohort already has in each set.
 *
 * Batch/year live in the admission JSON, which Postgres can't filter on
 * through Prisma — the same constraint `belongsToLecturer` works around (see
 * lib/lecturer-assignment.ts): a SQL `where` narrows to the branch/level/
 * sitting, and the one JSON field left is checked in memory.
 */
export async function countCohortSets(
  tenantId: string | null,
  selection: CohortSelection & { branchId: string },
): Promise<SetCounts> {
  const rows = await prisma.student.findMany({
    where: {
      tenantId: tenantId ?? undefined,
      branchId: selection.branchId,
      level: selection.level.toUpperCase(),
      sessionSlot: selection.sessionSlot,
      classType: "group",
      status: "active",
    },
    select: { admission: true, signupSet: true },
  });

  const counts: SetCounts = {};
  for (const row of rows) {
    if (batchOfAdmission(row.admission) !== selection.batch) continue;
    if (admissionBatchYear(row.admission) !== selection.year) continue;
    if (!isSignupSet(row.signupSet)) continue;
    counts[row.signupSet] = (counts[row.signupSet] ?? 0) + 1;
  }
  return counts;
}

export type CohortSplitDecision =
  | { splitting: false }
  /** `set` is null when splitting is on but both halves are already full. */
  | { splitting: true; set: SignupSet | null };

/**
 * The one call the signup route needs: is this cohort split, and if so which
 * half does a new signup land in (or is it full)?
 *
 * Best-effort on the race, like the rest of the signup handler's post-closure
 * writes (tuition charge, enrolment, tutor auto-assign all work the same way):
 * the count is read and acted on without a row lock, so two signups landing
 * in the same cohort in the same instant could both read "29 in Set A" and
 * both write in as the 30th. That is a rare, harmless overshoot of one or two
 * seats, not a correctness bug — it is never a reason to hold every signup in
 * a tenant behind one lock just to make this cohort's count exact to the seat.
 */
export async function resolveCohortSet(
  tenantId: string | null,
  selection: CohortSelection & { branchId: string },
): Promise<CohortSplitDecision> {
  const [defaults, overrides] = await Promise.all([
    readBranchSplitDefaults(tenantId ?? ""),
    readBatchSplitOverrides(tenantId ?? ""),
  ]);
  if (!isSplittingEnabledFor(defaults, overrides, selection)) return { splitting: false };

  const counts = await countCohortSets(tenantId, selection);
  return { splitting: true, set: nextAvailableSet(counts) };
}

/**
 * Every currently-full split cohort, shaped exactly like a manually-closed
 * signup slot — so the public/signup-time availability feed can merge this
 * list straight into the office's own closed-slot list with no other code
 * (the dropdown, the "suggest the next open batch" logic) needing to know two
 * different things can close a slot. See /api/school/signup-availability and
 * the signup route's own closure check.
 */
export async function computeCapacityClosedSignupSlots(tenantId: string | null): Promise<ClosedSignupSlot[]> {
  const [defaults, overrides, branches, students] = await Promise.all([
    readBranchSplitDefaults(tenantId ?? ""),
    readBatchSplitOverrides(tenantId ?? ""),
    prisma.branch.findMany({ where: { tenantId: tenantId ?? undefined }, select: { id: true, name: true } }),
    prisma.student.findMany({
      where: { tenantId: tenantId ?? undefined, classType: "group", status: "active" },
      select: { branchId: true, level: true, sessionSlot: true, admission: true, signupSet: true },
    }),
  ]);
  // Nothing anywhere splits — the overwhelmingly common case, including every
  // school that has never opened this setting — so skip the scan entirely.
  if (!overrides.length && !Object.keys(defaults).length) return [];

  const branchNameById = new Map(branches.map((branch) => [branch.id, branch.name]));
  const cohorts = new Map<string, CohortSelection & { counts: SetCounts }>();

  for (const student of students) {
    const branchName = student.branchId ? branchNameById.get(student.branchId) : null;
    if (!branchName) continue;
    const batch = batchOfAdmission(student.admission);
    const year = admissionBatchYear(student.admission);
    if (!batch || year === null) continue;

    const key = `${batch}|${year}|${student.level}|${student.sessionSlot}|${branchName.toLowerCase()}`;
    const entry = cohorts.get(key) ?? {
      batch,
      year,
      level: student.level,
      sessionSlot: student.sessionSlot,
      branch: branchName,
      counts: {} as SetCounts,
    };
    if (isSignupSet(student.signupSet)) {
      entry.counts[student.signupSet] = (entry.counts[student.signupSet] ?? 0) + 1;
    }
    cohorts.set(key, entry);
  }

  const full: ClosedSignupSlot[] = [];
  for (const cohort of cohorts.values()) {
    if (!isSplittingEnabledFor(defaults, overrides, cohort)) continue;
    if (!isCohortFull(cohort.counts)) continue;
    full.push({
      batch: cohort.batch,
      year: cohort.year,
      level: cohort.level,
      sessionSlot: cohort.sessionSlot as TimeSlot,
      branch: cohort.branch,
    });
  }
  return full;
}
