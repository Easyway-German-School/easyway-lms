import { describe, expect, it } from "vitest";
import {
  capacityForSet,
  cohortBaseLabel,
  cohortSetLabel,
  DEFAULT_SPLIT_BRANCH,
  isCohortFull,
  isSignupSet,
  isSplittingEnabledFor,
  nextAvailableSet,
  SET_CAPACITIES,
  SET_LETTERS,
  validateBatchSplitOverrides,
  validateBranchSplitDefaults,
  type SetCounts,
} from "@/lib/batch-splitting";

const selection = { batch: "January", year: 2027, level: "A1", sessionSlot: "morning", branch: "Lagos" };

describe("SET_CAPACITIES / capacityForSet", () => {
  it("Set A is 30, Set B is 15, in fill order", () => {
    expect(SET_CAPACITIES).toEqual([
      { set: "A", capacity: 30 },
      { set: "B", capacity: 15 },
    ]);
    expect(capacityForSet("A")).toBe(30);
    expect(capacityForSet("B")).toBe(15);
  });

  it("every letter in SET_LETTERS is a valid signup set, even ones with no active tier yet", () => {
    expect(SET_LETTERS).toContain("C");
    expect(isSignupSet("C")).toBe(true);
    expect(isSignupSet("Z")).toBe(false);
    // Reserved for a future tier, but not yet active — no capacity.
    expect(capacityForSet("C" as never)).toBeNull();
  });
});

describe("nextAvailableSet / isCohortFull — the fill-in-order rule", () => {
  it("starts in Set A when nobody has signed up yet", () => {
    expect(nextAvailableSet({})).toBe("A");
    expect(isCohortFull({})).toBe(false);
  });

  it("stays in Set A until it hits 30", () => {
    expect(nextAvailableSet({ A: 29 })).toBe("A");
    expect(nextAvailableSet({ A: 30 })).toBe("B");
  });

  it("moves to Set B once Set A is full, and stays there until 15", () => {
    const counts: SetCounts = { A: 30, B: 14 };
    expect(nextAvailableSet(counts)).toBe("B");
    expect(isCohortFull(counts)).toBe(false);
  });

  it("reads as full only once EVERY active tier is at capacity", () => {
    expect(isCohortFull({ A: 30, B: 15 })).toBe(true);
    expect(isCohortFull({ A: 30, B: 14 })).toBe(false);
    expect(nextAvailableSet({ A: 30, B: 15 })).toBeNull();
  });

  it("31st signup goes to Set B, 46th finds the cohort full (30 + 15)", () => {
    let counts: SetCounts = {};
    for (let i = 1; i <= 45; i++) {
      const set = nextAvailableSet(counts);
      expect(set).not.toBeNull();
      counts = { ...counts, [set as "A" | "B"]: (counts[set as "A" | "B"] ?? 0) + 1 };
    }
    expect(counts).toEqual({ A: 30, B: 15 });
    expect(isCohortFull(counts)).toBe(true);
    expect(nextAvailableSet(counts)).toBeNull();
  });
});

describe("isSplittingEnabledFor — branch default vs per-cohort override", () => {
  it("Lagos splits with no settings written at all (the code-level default)", () => {
    expect(isSplittingEnabledFor({}, [], selection)).toBe(true);
    expect(isSplittingEnabledFor({}, [], { ...selection, branch: "Abuja" })).toBe(false);
  });

  it("an explicit branch default overrides the Lagos fallback, case-insensitively", () => {
    expect(isSplittingEnabledFor({ Lagos: false }, [], selection)).toBe(false);
    expect(isSplittingEnabledFor({ abuja: true }, [], { ...selection, branch: "Abuja" })).toBe(true);
  });

  it("an exact-cohort override wins over the branch default either way", () => {
    const off = [{ ...selection, enabled: false }];
    expect(isSplittingEnabledFor({ Lagos: true }, off, selection)).toBe(false);

    const abujaSelection = { ...selection, branch: "Abuja" };
    const on = [{ ...abujaSelection, enabled: true }];
    expect(isSplittingEnabledFor({}, on, abujaSelection)).toBe(true);
    // A different batch/level/session/branch combination is untouched by the override.
    expect(isSplittingEnabledFor({}, on, { ...abujaSelection, level: "A2" })).toBe(false);
  });

  it("DEFAULT_SPLIT_BRANCH is Lagos", () => {
    expect(DEFAULT_SPLIT_BRANCH).toBe("Lagos");
  });
});

describe("labels — the tutor-facing naming requirement", () => {
  it("names a cohort, then appends ' - Set X' exactly as requested", () => {
    const base = cohortBaseLabel(selection);
    expect(cohortSetLabel(base, "A")).toBe(`${base} - Set A`);
    expect(cohortSetLabel(base, "B")).toBe(`${base} - Set B`);
  });

  it("an unsplit cohort's label is untouched", () => {
    const base = cohortBaseLabel(selection);
    expect(cohortSetLabel(base, null)).toBe(base);
    expect(cohortSetLabel(base, undefined)).toBe(base);
  });
});

describe("validators reject malformed admin input", () => {
  it("branch defaults must be a plain object of booleans", () => {
    expect(validateBranchSplitDefaults({ Lagos: true, Abuja: false })).toEqual({ Lagos: true, Abuja: false });
    expect(validateBranchSplitDefaults({ Lagos: "yes" })).toBeNull();
    expect(validateBranchSplitDefaults(null)).toBeNull();
    expect(validateBranchSplitDefaults([])).toBeNull();
  });

  it("overrides need every field, and dedupe by the same composite key", () => {
    const valid = [{ ...selection, enabled: true }];
    expect(validateBatchSplitOverrides(valid)).toEqual(valid);
    expect(validateBatchSplitOverrides([{ ...selection }])).toBeNull(); // missing `enabled`
    expect(validateBatchSplitOverrides([{ ...selection, level: "" , enabled: true }])).toBeNull();

    const duplicated = [{ ...selection, enabled: true }, { ...selection, enabled: false }];
    const deduped = validateBatchSplitOverrides(duplicated);
    expect(deduped).toHaveLength(1);
    expect(deduped?.[0].enabled).toBe(false); // last one wins
  });
});
