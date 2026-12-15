import { describe, expect, it } from "vitest";
import { referralBonusAmount } from "./referral-bonus";

describe("referralBonusAmount", () => {
  it("pays a partner company 10% of 980k for a travel package referral", () => {
    expect(referralBonusAmount({ isPartnerCompany: true, programmeType: "travel_package" })).toBe(98_000);
  });

  it("pays a partner company 10% of 150k for a class referral", () => {
    expect(referralBonusAmount({ isPartnerCompany: true, programmeType: "exam_prep" })).toBe(15_000);
    expect(referralBonusAmount({ isPartnerCompany: true, programmeType: "language_training" })).toBe(15_000);
  });

  it("pays everyone else 5% of 980k for a travel package referral", () => {
    expect(referralBonusAmount({ isPartnerCompany: false, programmeType: "travel_package" })).toBe(49_000);
  });

  it("pays everyone else a flat 10,000 for a class referral", () => {
    expect(referralBonusAmount({ isPartnerCompany: false, programmeType: "exam_prep" })).toBe(10_000);
    expect(referralBonusAmount({ isPartnerCompany: false, programmeType: "language_training" })).toBe(10_000);
  });
});
