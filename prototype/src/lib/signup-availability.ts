import { MONTH_NAMES, monthNameToIndex } from "@/lib/batch";
import { TIME_SLOTS, type TimeSlot } from "@/lib/class-times";
import { OFFERED_LEVELS } from "@/lib/levels";

export const SIGNUP_CLOSED_SLOTS_KEY = "signup.closedSlots";

/**
 * `branch` is the school's actual scope for a closure:
 *   - a branch name       — closed for that branch only.
 *   - `null`               — closed for every branch, chosen deliberately.
 *   - `undefined`          — a slot closed before branch scoping existed.
 *     Stored JSON simply omits the key, which is how this is told apart from
 *     an explicit `null`. Treated exactly like `null` (closes everywhere) so
 *     nothing that was already shut reopens itself, but the admin UI flags it
 *     as unscoped so staff can pick the branch it was actually meant for.
 */
export type ClosedSignupSlot = {
  batch: string;
  year: number;
  level: string;
  sessionSlot: TimeSlot;
  branch?: string | null;
};

function isTimeSlot(value: unknown): value is TimeSlot {
  return typeof value === "string" && (TIME_SLOTS as readonly string[]).includes(value);
}

function isClosedSignupSlot(value: unknown): value is ClosedSignupSlot {
  if (!value || typeof value !== "object") return false;
  const slot = value as Record<string, unknown>;
  const year = Number(slot.year);
  const branchOk =
    !("branch" in slot) || slot.branch === null || (typeof slot.branch === "string" && slot.branch.trim() !== "");
  return (
    monthNameToIndex(slot.batch) !== null &&
    Number.isInteger(year) &&
    year >= new Date().getFullYear() - 1 &&
    year <= new Date().getFullYear() + 5 &&
    typeof slot.level === "string" &&
    (OFFERED_LEVELS as readonly string[]).includes(slot.level.toUpperCase()) &&
    isTimeSlot(slot.sessionSlot) &&
    branchOk
  );
}

function normalizeSlot(slot: ClosedSignupSlot): ClosedSignupSlot {
  const normalized: ClosedSignupSlot = {
    batch: MONTH_NAMES[monthNameToIndex(slot.batch)!],
    year: Number(slot.year),
    level: slot.level.toUpperCase(),
    sessionSlot: slot.sessionSlot,
  };
  // Keep "no branch key at all" distinct from an explicit `null` — see the
  // type's doc comment. A legacy entry must never gain a `branch: null` key
  // just by being re-saved, or it becomes indistinguishable from a deliberate
  // "all branches" closure and the UI can no longer flag it for review.
  if ("branch" in slot) normalized.branch = slot.branch?.trim() || null;
  return normalized;
}

export function parseClosedSignupSlots(value: unknown): ClosedSignupSlot[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isClosedSignupSlot).map(normalizeSlot);
}

/** Unscoped — created before branch scoping existed, or deliberately "all branches". */
export function isUnbranchedClosure(slot: ClosedSignupSlot): boolean {
  return slot.branch === null || slot.branch === undefined;
}

export function signupSlotIsClosed(
  closedSlots: ClosedSignupSlot[],
  selection: { batch: string; year: number; level: string; sessionSlot: string; branch?: string | null },
): boolean {
  const monthIndex = monthNameToIndex(selection.batch);
  return closedSlots.some(
    (slot) =>
      monthIndex !== null &&
      monthNameToIndex(slot.batch) === monthIndex &&
      slot.year === selection.year &&
      slot.level === selection.level.toUpperCase() &&
      slot.sessionSlot === selection.sessionSlot &&
      // A closure with no branch scope closes every branch (that is the whole
      // bug being fixed for anything saved from here on — see
      // isUnbranchedClosure). A scoped closure matches only its own branch.
      (isUnbranchedClosure(slot) || slot.branch === (selection.branch ?? null)),
  );
}

export function validateClosedSignupSlots(value: unknown): ClosedSignupSlot[] | null {
  if (!Array.isArray(value) || !value.every(isClosedSignupSlot)) return null;
  const unique = new Map<string, ClosedSignupSlot>();
  for (const slot of value) {
    const normalized = normalizeSlot(slot);
    const branchKey =
      normalized.branch === undefined ? "\u0000missing" : normalized.branch === null ? "\u0000all" : normalized.branch;
    unique.set(
      `${normalized.batch}|${normalized.year}|${normalized.level}|${normalized.sessionSlot}|${branchKey}`,
      normalized,
    );
  }
  return [...unique.values()];
}
