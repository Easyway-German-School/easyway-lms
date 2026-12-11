import { describe as suite, expect, it } from "vitest";

import {
  MIN_PART_PAYMENT,
  resolvePartialPaymentAmount,
  isTravelPackagePathway,
  isExamPreparatoryPathway,
  examPreparatoryPriceForLevel,
  tuitionFeeFor,
  requiredDepositFor,
  travelPackagePrice,
  travelPackageMinFirstPayment,
  hasPaidAnyTuition,
  isRegistrationFeePayment,
  receivedPaymentFilter,
  excludeRegistrationFeeWhere,
} from "./payment";

/**
 * `resolvePartialPaymentAmount` is the only thing between "a student types how
 * much tuition to pay" and "a student pays less than the 60% the school enrols
 * on". Every branch of it is money, so every branch is tested.
 *
 * Figures throughout use the launch A1 standard-tier numbers: ₦150,000 fee,
 * ₦90,000 (60%) deposit.
 */

// The built-in defaults, pinned: if either moves, this file should say so.
const TRAVEL_PACKAGE_PRICE = travelPackagePrice();
const TRAVEL_PACKAGE_MIN_FIRST_PAYMENT = travelPackageMinFirstPayment();

const FEE = 150_000;
const DEPOSIT = 90_000;

suite("resolvePartialPaymentAmount — first payment (deposit not yet met)", () => {
  it("rejects anything below the 60% deposit and names the figure", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 50_000,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("₦90,000");
      expect(result.error).toContain("branch office");
    }
  });

  it("accepts exactly the 60% deposit", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: DEPOSIT,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 0,
    });
    expect(result).toEqual({ ok: true, amount: 90_000, settlesAccount: false });
  });

  it("accepts an amount between 60% and 100% (the ₦120k case)", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 120_000,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 0,
    });
    expect(result).toEqual({ ok: true, amount: 120_000, settlesAccount: false });
  });

  it("clamps an over-payment down to the full fee and flags it settles the account", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 999_999,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 0,
    });
    expect(result).toEqual({ ok: true, amount: 150_000, settlesAccount: true });
  });

  it("treats the floor against what is already in — a ₦20k top-up onto ₦75k reaches the deposit", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 20_000,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 75_000,
    });
    expect(result).toEqual({ ok: true, amount: 20_000, settlesAccount: false });
  });

  it("rejects a top-up that still would not reach the deposit", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 5_000,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 75_000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("₦15,000");
  });
});

suite("resolvePartialPaymentAmount — top-up (deposit already met)", () => {
  it("allows a free-form top-up above MIN_PART_PAYMENT", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 10_000,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 90_000,
    });
    expect(result).toEqual({ ok: true, amount: 10_000, settlesAccount: false });
  });

  it("rejects a dust top-up below MIN_PART_PAYMENT", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 100,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 90_000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(`₦${MIN_PART_PAYMENT.toLocaleString("en-NG")}`);
  });

  it("clamps a top-up to the remaining balance", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 100_000,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 120_000,
    });
    expect(result).toEqual({ ok: true, amount: 30_000, settlesAccount: true });
  });
});

suite("resolvePartialPaymentAmount — guards", () => {
  it("rejects when nothing is outstanding", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 10_000,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 150_000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("nothing outstanding");
  });

  it("normalises a negative / NaN / string request before checking the floor", () => {
    for (const bad of [-5000, Number.NaN, "abc", null, undefined]) {
      const result = resolvePartialPaymentAmount({
        requestedAmount: bad,
        tuitionFee: FEE,
        requiredDeposit: DEPOSIT,
        alreadyPaid: 0,
      });
      expect(result.ok).toBe(false);
    }
  });

  it("rounds a fractional request to whole naira before the floor test", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 89_999.99,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 0,
    });
    // 89,999.99 rounds to 90,000 — clears the deposit.
    expect(result).toEqual({ ok: true, amount: 90_000, settlesAccount: false });
  });

  it("rejects a fractional request that rounds below the deposit", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 89_999.01,
      tuitionFee: FEE,
      requiredDeposit: DEPOSIT,
      alreadyPaid: 0,
    });
    expect(result.ok).toBe(false);
  });
});

/**
 * Travel Package: a flat ₦980,000 that REPLACES the per-level ladder, with a
 * ₦588,000 (60%) minimum first payment — the same deposit rate as every
 * other pathway, just computed once against the flat price instead of per
 * level. These are the only two functions that decide the price and the
 * floor — everything else (cohort, lock, dashboard) just reads whatever
 * these two return.
 */
suite("isTravelPackagePathway", () => {
  it("matches the exact pathway, case- and whitespace-insensitively", () => {
    expect(isTravelPackagePathway("Travel Package")).toBe(true);
    expect(isTravelPackagePathway("travel package")).toBe(true);
    expect(isTravelPackagePathway("  TRAVEL PACKAGE  ")).toBe(true);
    expect(isTravelPackagePathway("Travel   Package")).toBe(true);
  });

  it("does not match any other pathway, or nothing at all", () => {
    expect(isTravelPackagePathway("Language training")).toBe(false);
    expect(isTravelPackagePathway("Nursing career path")).toBe(false);
    expect(isTravelPackagePathway(null)).toBe(false);
    expect(isTravelPackagePathway(undefined)).toBe(false);
    expect(isTravelPackagePathway("")).toBe(false);
  });
});

suite("tuitionFeeFor — Travel Package", () => {
  it("prices at the flat ₦980,000 whatever the level or branch", () => {
    for (const level of ["A1", "A2", "B1", "B2", "C1"]) {
      for (const branch of [null, "Lagos", "Abuja", "Online"]) {
        expect(tuitionFeeFor({ level, branch, pathway: "Travel Package" })).toBe(TRAVEL_PACKAGE_PRICE);
      }
    }
  });

  it("wins over the private one-to-one flat price when both are somehow set", () => {
    expect(tuitionFeeFor({ level: "B1", branch: "Abuja", classType: "private", pathway: "Travel Package" })).toBe(
      TRAVEL_PACKAGE_PRICE,
    );
  });

  it("leaves every non-Travel-Package student on the normal table", () => {
    expect(tuitionFeeFor({ level: "A1", branch: "Lagos", pathway: "Language training" })).toBe(150000);
    expect(tuitionFeeFor({ level: "A1", branch: "Lagos" })).toBe(150000);
  });
});

suite("requiredDepositFor — Travel Package", () => {
  it("is the flat 60% floor (₦588,000) read off the price book, not recomputed per level", () => {
    const deposit = requiredDepositFor({ level: "A1", branch: null, pathway: "Travel Package" });
    expect(deposit).toBe(TRAVEL_PACKAGE_MIN_FIRST_PAYMENT);
    expect(deposit).toBe(Math.round(TRAVEL_PACKAGE_PRICE * 0.6));
  });

  it("leaves every non-Travel-Package student on the normal 60% deposit", () => {
    expect(requiredDepositFor({ level: "A1", branch: "Lagos" })).toBe(90000);
  });
});

suite("isExamPreparatoryPathway", () => {
  it("matches the exam-prep spellings, case-insensitively", () => {
    expect(isExamPreparatoryPathway("Exam Preparatory")).toBe(true);
    expect(isExamPreparatoryPathway("exam preparatory")).toBe(true);
    expect(isExamPreparatoryPathway("  Exam Preparatory  ")).toBe(true);
    expect(isExamPreparatoryPathway("Exam prep")).toBe(true);
    expect(isExamPreparatoryPathway("Exam preparation")).toBe(true);
    expect(isExamPreparatoryPathway("Travel Package")).toBe(false);
    expect(isExamPreparatoryPathway("Language training")).toBe(false);
    expect(isExamPreparatoryPathway(null)).toBe(false);
    expect(isExamPreparatoryPathway(undefined)).toBe(false);
    expect(isExamPreparatoryPathway("")).toBe(false);
  });
});

suite("examPreparatoryPriceForLevel", () => {
  it("prices A1–B2 off its own ladder", () => {
    expect(examPreparatoryPriceForLevel("A1")).toBe(100_000);
    expect(examPreparatoryPriceForLevel("A2")).toBe(110_000);
    expect(examPreparatoryPriceForLevel("B1")).toBe(120_000);
    expect(examPreparatoryPriceForLevel("B2")).toBe(130_000);
  });

  it("falls back to the B2 price for a level this package does not run (e.g. C1)", () => {
    expect(examPreparatoryPriceForLevel("C1")).toBe(130_000);
    expect(examPreparatoryPriceForLevel(null)).toBe(130_000);
    expect(examPreparatoryPriceForLevel("junk")).toBe(130_000);
  });
});

suite("tuitionFeeFor — Exam Preparatory", () => {
  it("prices off the exam-prep ladder whatever the branch, on top of the ordinary table", () => {
    for (const branch of [null, "Lagos", "Abuja", "Online"]) {
      expect(tuitionFeeFor({ level: "A1", branch, pathway: "Exam Preparatory" })).toBe(100_000);
      expect(tuitionFeeFor({ level: "B2", branch, pathway: "Exam Preparatory" })).toBe(130_000);
    }
  });

  it("wins over the private one-to-one flat price when both are somehow set", () => {
    expect(tuitionFeeFor({ level: "B1", branch: "Abuja", classType: "private", pathway: "Exam Preparatory" })).toBe(
      120_000,
    );
  });

  it("loses to Travel Package when a student is somehow on both", () => {
    expect(tuitionFeeFor({ level: "A1", branch: "Lagos", pathway: "Travel Package" })).toBe(TRAVEL_PACKAGE_PRICE);
  });

  it("leaves every non-Exam-Preparatory student on the normal table", () => {
    expect(tuitionFeeFor({ level: "A1", branch: "Lagos", pathway: "Language training" })).toBe(150000);
    expect(tuitionFeeFor({ level: "A1", branch: "Lagos" })).toBe(150000);
  });
});

suite("requiredDepositFor — Exam Preparatory", () => {
  it("is the whole exam-prep fee — this package has no part payment", () => {
    expect(requiredDepositFor({ level: "A1", branch: "Lagos", pathway: "Exam Preparatory" })).toBe(100_000);
    expect(requiredDepositFor({ level: "B2", branch: "Lagos", pathway: "Exam Preparatory" })).toBe(130_000);
    expect(requiredDepositFor({ level: "A1", branch: "Lagos", pathway: "Exam prep" })).toBe(100_000);
  });
});

suite("resolvePartialPaymentAmount — Travel Package's 60%-then-flexible shape", () => {
  const FEE = TRAVEL_PACKAGE_PRICE;
  const FLOOR = TRAVEL_PACKAGE_MIN_FIRST_PAYMENT;

  it("rejects a first payment under ₦588,000", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 500_000,
      tuitionFee: FEE,
      requiredDeposit: FLOOR,
      alreadyPaid: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("₦588,000");
  });

  it("accepts exactly ₦588,000 as the first payment", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: FLOOR,
      tuitionFee: FEE,
      requiredDeposit: FLOOR,
      alreadyPaid: 0,
    });
    expect(result).toEqual({ ok: true, amount: 588_000, settlesAccount: false });
  });

  it("once past the floor, accepts a free-form top-up of any size ≥ MIN_PART_PAYMENT", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 37_500,
      tuitionFee: FEE,
      requiredDeposit: FLOOR,
      alreadyPaid: 588_000,
    });
    expect(result).toEqual({ ok: true, amount: 37_500, settlesAccount: false });
  });

  it("clamps an over-payment to the remaining balance and flags it settles the account", () => {
    const result = resolvePartialPaymentAmount({
      requestedAmount: 999_999_999,
      tuitionFee: FEE,
      requiredDeposit: FLOOR,
      alreadyPaid: 900_000,
    });
    expect(result).toEqual({ ok: true, amount: 80_000, settlesAccount: true });
  });
});

suite("hasPaidAnyTuition — gate for the enrolment letter", () => {
  it("is false for a student with no payments", () => {
    expect(hasPaidAnyTuition([])).toBe(false);
  });

  suite("registration fee exclusion", () => {
    it("recognizes registration-fee descriptions regardless of case or surrounding text", () => {
      expect(isRegistrationFeePayment("Registration fee for Language training")).toBe(true);
      expect(isRegistrationFeePayment(" registration FEE for returning student ")).toBe(true);
      expect(isRegistrationFeePayment("Tuition payment for A2")).toBe(false);
    });

    it("uses a case-insensitive database predicate so registration never reduces tuition", () => {
      expect(receivedPaymentFilter()).toMatchObject({
        OR: [
          { description: null },
          { NOT: { description: { contains: "Registration fee", mode: "insensitive" } } },
        ],
      });
      expect(excludeRegistrationFeeWhere()).toEqual({
        OR: [
          { description: null },
          { NOT: { description: { contains: "Registration fee", mode: "insensitive" } } },
        ],
      });
    });
  });

  it("is false when only the registration fee has been paid", () => {
    expect(hasPaidAnyTuition([{ status: "completed", description: "Registration fee for Language training", amount: 5000 }])).toBe(false);
  });

  it("is false when the only tuition payment failed or is still pending", () => {
    expect(hasPaidAnyTuition([{ status: "failed", description: "Tuition", amount: 150000 }])).toBe(false);
    expect(hasPaidAnyTuition([{ status: "pending", description: "Tuition", amount: 150000 }])).toBe(false);
  });

  it("is true after a part payment toward tuition", () => {
    expect(hasPaidAnyTuition([{ status: "partial", description: "Part payment for Travel Package", amount: 405000 }])).toBe(true);
  });

  it("is true after a full payment, even alongside the registration fee", () => {
    expect(
      hasPaidAnyTuition([
        { status: "completed", description: "Registration fee", amount: 5000 },
        { status: "completed", description: "Full payment for A1", amount: 150000 },
      ]),
    ).toBe(true);
  });

  it("ignores a zero-value row", () => {
    expect(hasPaidAnyTuition([{ status: "completed", description: "Tuition", amount: 0 }])).toBe(false);
  });
});
