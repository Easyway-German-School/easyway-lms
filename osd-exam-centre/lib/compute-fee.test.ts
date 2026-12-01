import { describe, expect, it } from "vitest";
import { computeFee, levelHasIndividualModules } from "./booking";

const session = {
  feeWholeExam: 180_000,
  modulePrices: [
    { module: "reading", price: 30_000 },
    { module: "listening", price: 30_000 },
    { module: "writing", price: 60_000 },
    { module: "speaking", price: 60_000 },
  ],
};

/** B1 modular pricing: ₦50k per skill, ₦200k whole exam. */
const b1Session = {
  feeWholeExam: 200_000,
  modulePrices: [
    { module: "reading", price: 50_000 },
    { module: "listening", price: 50_000 },
    { module: "writing", price: 50_000 },
    { module: "speaking", price: 50_000 },
  ],
};

describe("computeFee", () => {
  it("charges the whole-exam price for [\"full\"]", () => {
    expect(computeFee(session, ["full"])).toBe(180_000);
  });

  it("sums individually-priced modules", () => {
    expect(computeFee(session, ["reading", "listening"])).toBe(60_000);
  });

  it("returns null for a module this session never priced", () => {
    expect(computeFee({ feeWholeExam: 100, modulePrices: [] }, ["reading"])).toBeNull();
  });
});

describe("B1 modular fees (₦50k each)", () => {
  it("only B1 offers individual modules on the public flow", () => {
    expect(levelHasIndividualModules("B1")).toBe(true);
    expect(levelHasIndividualModules("b1")).toBe(true);
    expect(levelHasIndividualModules("A2")).toBe(false);
    expect(levelHasIndividualModules("B2")).toBe(false);
  });

  it("prices any selected subset and the full four-module total", () => {
    expect(computeFee(b1Session, ["full"])).toBe(200_000);
    expect(computeFee(b1Session, ["reading"])).toBe(50_000);
    expect(computeFee(b1Session, ["reading", "listening"])).toBe(100_000);
    expect(computeFee(b1Session, ["reading", "listening", "writing"])).toBe(150_000);
    expect(computeFee(b1Session, ["reading", "listening", "writing", "speaking"])).toBe(200_000);
  });

  it("still prices Lesen/Hören/Schreiben/Sprechen when the sitting only has Written/Oral rows", () => {
    const writtenOralOnly = {
      level: "B1",
      feeWholeExam: 200_000,
      modulePrices: [
        { module: "written", price: 150_000 },
        { module: "oral", price: 50_000 },
      ],
    };
    expect(computeFee(writtenOralOnly, ["reading", "listening"])).toBe(100_000);
    expect(computeFee(writtenOralOnly, ["reading", "listening", "writing", "speaking"])).toBe(200_000);
  });
});

describe("publicModulePrices", () => {
  it("exposes only the four B1 skills at ₦50k when Written/Oral are what the sitting stored", async () => {
    const { publicModulePrices } = await import("./booking");
    const prices = publicModulePrices({
      level: "B1",
      feeWholeExam: 200_000,
      modulePrices: [
        { module: "written", price: 150_000 },
        { module: "oral", price: 50_000 },
      ],
    });
    expect(prices.map((p) => p.module)).toEqual(["reading", "listening", "writing", "speaking"]);
    expect(prices.every((p) => p.price === 50_000)).toBe(true);
  });
});
