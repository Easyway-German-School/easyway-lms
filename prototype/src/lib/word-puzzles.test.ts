import { describe, expect, it } from "vitest";
import { dailySeed, scoreWortbauWord } from "@/lib/word-puzzles";
import { isMonthDumpWindow, schoolCalendarParts } from "@/lib/month-dump-window";

describe("word puzzles", () => {
  it("scores longer words higher", () => {
    expect(scoreWortbauWord("HAUS")).toBeGreaterThan(scoreWortbauWord("EI"));
  });

  it("names a stable daily seed", () => {
    expect(dailySeed(new Date("2026-11-28T12:00:00Z"))).toMatch(/2026-11-28/);
  });
});

describe("month dump window", () => {
  it("opens in the last five days of the month", () => {
    expect(isMonthDumpWindow(new Date("2026-11-28T12:00:00Z"))).toBe(true);
    expect(isMonthDumpWindow(new Date("2026-11-10T12:00:00Z"))).toBe(false);
  });

  it("labels November correctly", () => {
    const parts = schoolCalendarParts(new Date("2026-11-28T12:00:00Z"));
    expect(parts.monthLabel).toBe("November");
    expect(parts.year).toBe(2026);
  });
});
