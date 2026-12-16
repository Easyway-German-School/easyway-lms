import { describe, expect, it } from "vitest";
import {
  isUnbranchedClosure,
  parseClosedSignupSlots,
  signupSlotIsClosed,
  validateClosedSignupSlots,
  type ClosedSignupSlot,
} from "@/lib/signup-availability";

describe("closed signup slots", () => {
  const slot: ClosedSignupSlot = {
    batch: "October",
    year: new Date().getFullYear(),
    level: "A1",
    sessionSlot: "morning",
    branch: "Lagos",
  };

  it("closes only the selected month, year, level, session and branch", () => {
    expect(signupSlotIsClosed([slot], slot)).toBe(true);
    expect(signupSlotIsClosed([slot], { ...slot, sessionSlot: "evening" })).toBe(false);
    expect(signupSlotIsClosed([slot], { ...slot, level: "A2" })).toBe(false);
    expect(signupSlotIsClosed([slot], { ...slot, year: slot.year + 1 })).toBe(false);
    // The actual bug being fixed: a Lagos-only closure must not block Abuja.
    expect(signupSlotIsClosed([slot], { ...slot, branch: "Abuja" })).toBe(false);
    expect(signupSlotIsClosed([slot], { ...slot, branch: null })).toBe(false);
  });

  it("an explicit 'all branches' closure (branch: null) blocks every branch", () => {
    const allBranches: ClosedSignupSlot = { ...slot, branch: null };
    expect(signupSlotIsClosed([allBranches], { ...slot, branch: "Lagos" })).toBe(true);
    expect(signupSlotIsClosed([allBranches], { ...slot, branch: "Abuja" })).toBe(true);
    expect(signupSlotIsClosed([allBranches], { ...slot, branch: null })).toBe(true);
  });

  it("a legacy closure with no branch key at all also blocks every branch, and is flagged unscoped", () => {
    const legacy: ClosedSignupSlot = { batch: slot.batch, year: slot.year, level: slot.level, sessionSlot: slot.sessionSlot };
    expect(isUnbranchedClosure(legacy)).toBe(true);
    expect(isUnbranchedClosure({ ...legacy, branch: null })).toBe(true);
    expect(isUnbranchedClosure({ ...legacy, branch: "Lagos" })).toBe(false);
    expect(signupSlotIsClosed([legacy], { ...slot, branch: "Lagos" })).toBe(true);
    expect(signupSlotIsClosed([legacy], { ...slot, branch: "Abuja" })).toBe(true);
  });

  it("normalizes validated values and ignores malformed stored entries", () => {
    expect(validateClosedSignupSlots([slot])).toEqual([slot]);
    expect(validateClosedSignupSlots([{ ...slot, sessionSlot: "late" }])).toBeNull();
    expect(validateClosedSignupSlots([{ ...slot, branch: "" }])).toBeNull();
    expect(parseClosedSignupSlots([{ ...slot, batch: "Smarch" }])).toEqual([]);
  });

  it("keeps a branch-scoped and an unscoped closure for the same slot as distinct rows", () => {
    const legacy: ClosedSignupSlot = { batch: slot.batch, year: slot.year, level: slot.level, sessionSlot: slot.sessionSlot };
    const result = validateClosedSignupSlots([legacy, slot, { ...slot, branch: "Abuja" }]);
    expect(result).toHaveLength(3);
  });
});
