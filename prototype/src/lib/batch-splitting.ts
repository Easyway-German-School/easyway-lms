/**
 * BATCH SPLITTING — Set A / Set B, live from the January 2027 intake.
 *
 * The office stopped wanting one big class to grow without limit: past a
 * point a group gets too large to actually teach well. From January 2027, a
 * cohort (one branch + level + sitting + intake month) can be split into
 * named sets — Set A (up to 30 students), then Set B (up to 15) — so a tutor
 * never inherits a room bigger than either cap. A student never sees their
 * own set: they pick the same batch/level/sitting they always did, and the
 * system places them into whichever one still has room, in SET_CAPACITIES
 * order. Once every open tier is full the cohort reads as closed to new
 * signups, exactly like an office-closed slot (see lib/signup-availability.ts),
 * and the signup form's existing "suggest the next open batch" logic takes
 * over with no changes of its own. Only Set A and Set B are switched on for
 * now; SET_CAPACITIES is where a Set C gets added the day the office needs one.
 *
 * Splitting is NOT a single on/off switch. A school runs several branches,
 * and only one of them (Lagos, for now) should split by default — every other
 * branch stays unsplit (uncapped, exactly like before) until someone turns it
 * on for a specific cohort or for the whole branch. Two settings carry that:
 *
 *   BRANCH_SPLIT_DEFAULTS_KEY   branch name -> on/off, the fallback nothing
 *                               else overrides. A branch missing from this
 *                               map defaults to DEFAULT_SPLIT_BRANCH only.
 *   BATCH_SPLIT_OVERRIDES_KEY   a list of exact (branch, batch, year, level,
 *                               sitting) overrides, for turning splitting on
 *                               or off for one specific cohort without
 *                               touching the branch's default.
 *
 * Pure module (no prisma, no next) — see signup-availability.ts for why: the
 * admin settings screen and the public signup form both need the shapes and
 * the label helper, and the database reads live in batch-splitting-server.ts.
 */

import { MONTH_NAMES, monthNameToIndex } from "@/lib/batch";
import { TIME_SLOTS, slotLabel, type TimeSlot } from "@/lib/class-times";
import { OFFERED_LEVELS } from "@/lib/levels";

export const BRANCH_SPLIT_DEFAULTS_KEY = "batchSplitting.branchDefaults";
export const BATCH_SPLIT_OVERRIDES_KEY = "batchSplitting.overrides";

/** The one branch that splits out of the box. Every other branch starts off. */
export const DEFAULT_SPLIT_BRANCH = "Lagos";

/**
 * Every letter a cohort's `Student.signupSet` is EVER allowed to hold — wider
 * than SET_CAPACITIES on purpose, as open slots for the office to grow into.
 * Only January 2027's Set A (30) and Set B (15) are switched on below; C
 * through F already validate and store cleanly, so turning one on later is
 * exactly one line in SET_CAPACITIES, never a schema or validation change.
 */
export const SET_LETTERS = ["A", "B", "C", "D", "E", "F"] as const;

export type SignupSet = (typeof SET_LETTERS)[number];

export function isSignupSet(value: unknown): value is SignupSet {
  return typeof value === "string" && (SET_LETTERS as readonly string[]).includes(value);
}

export type SetTier = { set: SignupSet; capacity: number };

/**
 * Which sets are actually open for a new signup to land in, IN FILL ORDER,
 * and how big each one is. Set A fills to capacity first, then Set B, then
 * the cohort reads as full — see nextAvailableSet/isCohortFull below. Only
 * two tiers exist for January 2027; adding a Set C later (more room needed,
 * or a third tutor) is appending one line here — `{ set: "C", capacity: 20 }`
 * — nothing else in this file, the signup route, or the admin UI changes.
 */
export const SET_CAPACITIES: readonly SetTier[] = [
  { set: "A", capacity: 30 },
  { set: "B", capacity: 15 },
];

/** One cohort: a branch's one sitting of one level, for one intake month. */
export type CohortSelection = {
  batch: string;
  year: number;
  level: string;
  sessionSlot: string;
  /** Always a real branch — unlike a closed-signup-slot, a split has no "every branch" meaning. */
  branch: string;
};

/** branch name -> whether that branch splits its cohorts by default. Missing = DEFAULT_SPLIT_BRANCH only. */
export type BranchSplitDefaults = Record<string, boolean>;

export type BatchSplitOverride = CohortSelection & { enabled: boolean };

function isTimeSlot(value: unknown): value is TimeSlot {
  return typeof value === "string" && (TIME_SLOTS as readonly string[]).includes(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isBatchSplitOverride(value: unknown): value is BatchSplitOverride {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  const year = Number(row.year);
  return (
    monthNameToIndex(row.batch) !== null &&
    Number.isInteger(year) &&
    year >= new Date().getFullYear() - 1 &&
    year <= new Date().getFullYear() + 5 &&
    typeof row.level === "string" &&
    (OFFERED_LEVELS as readonly string[]).includes(row.level.toUpperCase()) &&
    isTimeSlot(row.sessionSlot) &&
    isNonEmptyString(row.branch) &&
    typeof row.enabled === "boolean"
  );
}

function normalizeOverride(row: BatchSplitOverride): BatchSplitOverride {
  return {
    batch: MONTH_NAMES[monthNameToIndex(row.batch)!],
    year: Number(row.year),
    level: row.level.toUpperCase(),
    sessionSlot: row.sessionSlot,
    branch: row.branch.trim(),
    enabled: row.enabled,
  };
}

export function parseBatchSplitOverrides(value: unknown): BatchSplitOverride[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isBatchSplitOverride).map(normalizeOverride);
}

/** Strict counterpart for a POST body: null means "reject the whole save", same contract as validateClosedSignupSlots. */
export function validateBatchSplitOverrides(value: unknown): BatchSplitOverride[] | null {
  if (!Array.isArray(value) || !value.every(isBatchSplitOverride)) return null;
  const unique = new Map<string, BatchSplitOverride>();
  for (const row of value) {
    const normalized = normalizeOverride(row);
    unique.set(
      `${normalized.batch}|${normalized.year}|${normalized.level}|${normalized.sessionSlot}|${normalized.branch.toLowerCase()}`,
      normalized,
    );
  }
  return [...unique.values()];
}

export function parseBranchSplitDefaults(value: unknown): BranchSplitDefaults {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: BranchSplitDefaults = {};
  for (const [name, enabled] of Object.entries(value as Record<string, unknown>)) {
    if (isNonEmptyString(name) && typeof enabled === "boolean") out[name.trim()] = enabled;
  }
  return out;
}

export function validateBranchSplitDefaults(value: unknown): BranchSplitDefaults | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.every(([name, enabled]) => isNonEmptyString(name) && typeof enabled === "boolean")) return null;
  return parseBranchSplitDefaults(value);
}

function overrideKey(selection: CohortSelection): string {
  const monthIndex = monthNameToIndex(selection.batch);
  const month = monthIndex !== null ? MONTH_NAMES[monthIndex] : selection.batch;
  return `${month}|${selection.year}|${selection.level.toUpperCase()}|${selection.sessionSlot}|${selection.branch.trim().toLowerCase()}`;
}

/**
 * Is THIS cohort split into Set A / Set B?
 *
 * An exact override always wins — that is the whole point of letting the
 * office turn splitting on or off for one specific batch/sitting without
 * touching the branch's overall default. Failing that, the branch's own
 * default decides, and failing THAT, only DEFAULT_SPLIT_BRANCH (Lagos) splits
 * — every other branch is unsplit until someone opts it in.
 */
export function isSplittingEnabledFor(
  branchDefaults: BranchSplitDefaults,
  overrides: BatchSplitOverride[],
  selection: CohortSelection,
): boolean {
  const key = overrideKey(selection);
  const override = overrides.find((row) => overrideKey(row) === key);
  if (override) return override.enabled;

  const branchName = selection.branch.trim();
  const matchedDefault = Object.entries(branchDefaults).find(
    ([name]) => name.toLowerCase() === branchName.toLowerCase(),
  );
  if (matchedDefault) return matchedDefault[1];

  return branchName.toLowerCase() === DEFAULT_SPLIT_BRANCH.toLowerCase();
}

/** How many active students a cohort already has in each set — only the sets actually present need a key. */
export type SetCounts = Partial<Record<SignupSet, number>>;

/** Which set a new signup into this cohort lands in, following SET_CAPACITIES in order — or null when every open tier is full. */
export function nextAvailableSet(counts: SetCounts): SignupSet | null {
  for (const tier of SET_CAPACITIES) {
    if ((counts[tier.set] ?? 0) < tier.capacity) return tier.set;
  }
  return null;
}

/** Every open tier at capacity — the cohort is closed to new group signups. */
export function isCohortFull(counts: SetCounts): boolean {
  return SET_CAPACITIES.every((tier) => (counts[tier.set] ?? 0) >= tier.capacity);
}

/** The cap for one set, or null when it isn't one of the currently-open tiers. */
export function capacityForSet(set: SignupSet): number | null {
  return SET_CAPACITIES.find((tier) => tier.set === set)?.capacity ?? null;
}

/**
 * "A1 January 2027 — Morning", the same wording wherever a cohort needs a
 * human label — the admin split control, the tutor assignment group picker,
 * admin notifications. Never shown to a student.
 */
export function cohortBaseLabel(selection: CohortSelection): string {
  return `${selection.level} ${selection.batch} ${selection.year} — ${slotLabel(selection.sessionSlot as TimeSlot).split(" — ")[0]}`;
}

/** Appends " - Set A" / " - Set B" — the exact wording the office asked for, so two halves of one cohort are never confused. */
export function cohortSetLabel(baseLabel: string, set: SignupSet | null | undefined): string {
  return set ? `${baseLabel} - Set ${set}` : baseLabel;
}
