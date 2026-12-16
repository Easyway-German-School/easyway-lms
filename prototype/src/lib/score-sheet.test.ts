import { describe, expect, it } from "vitest";
import { emptyMarks, parseMark, reportScores, sheetStatus, type Marks } from "@/lib/score-sheet";
import { courseworkAverage } from "@/lib/grading";

const fullV1: Marks = {
  ...emptyMarks(),
  assignmentWriting: 7.5,
  assignmentReading: 7.5,
  assignmentSpeaking: 7.5,
  assignmentListening: 7.5,
  mockTest: 10,
  examWriting: 15,
  examReading: 15,
  examSpeaking: 15,
  examListening: 15,
};

const fullV2: Marks = {
  ...emptyMarks(),
  testWriting: 40,
  testReading: 40,
  testSpeaking: 40,
  testListening: 40,
  examWriting: 60,
  examReading: 60,
  examSpeaking: 60,
  examListening: 60,
};

describe("reportScores — v1 (frozen, historical)", () => {
  it("gives 25 per skill and 100 for full marks", () => {
    expect(reportScores(fullV1, 1)).toEqual({
      skills: { reading: 25, listening: 25, writing: 25, speaking: 25 },
      total: 100,
      passed: true,
      scoringVersion: 1,
    });
  });

  it("waits for all nine marks — a blank is not a zero", () => {
    expect(reportScores({ ...fullV1, mockTest: null }, 1)).toBeNull();
    expect(reportScores({ ...fullV1, mockTest: 0 }, 1)?.total).toBe(90);
  });

  it("always prints four skills that add up to the rounded gradebook total", () => {
    for (let test = 0; test <= 10; test += 0.5) {
      for (let a = 0; a <= 7.5; a += 0.5) {
        const result = reportScores({ ...fullV1, mockTest: test, assignmentReading: a, examSpeaking: 7.5 }, 1)!;
        // 100, less the assignment, test and exam marks being varied.
        expect(result.total).toBe(Math.round(100 - 7.5 + a - 10 + test - 7.5));
        expect(Object.values(result.skills).reduce((x, y) => x + y, 0)).toBe(result.total);
        expect(Math.max(...Object.values(result.skills))).toBeLessThanOrEqual(25);
      }
    }
  });

  it("agrees with the average the certificate computes from the mirrored marks", () => {
    const result = reportScores({ ...fullV1, mockTest: 3.5, examReading: 4, assignmentSpeaking: 2.5 }, 1)!;
    const mirrored = Object.entries(result.skills).map(([type, score]) => ({ type, score: score * 4 }));
    // A stray online quiz must not drag the official result away from the report.
    expect(courseworkAverage([...mirrored, { type: "quiz", score: 0 }])).toBe(result.total);
  });
});

describe("reportScores — v2 (Test/40 + Exam/60 per skill, /400 grand total)", () => {
  it("gives 100 per skill and 400 raw for full marks, scaled to 100 for pass/fail", () => {
    const result = reportScores(fullV2, 2)!;
    expect(result.raw).toEqual({
      skills: { reading: 100, listening: 100, writing: 100, speaking: 100 },
      total: 400,
      maxTotal: 400,
    });
    expect(result.total).toBe(100);
    expect(result.passed).toBe(true);
    expect(result.scoringVersion).toBe(2);
  });

  it("waits for all eight marks — a blank is not a zero", () => {
    expect(reportScores({ ...fullV2, testWriting: null }, 2)).toBeNull();
    expect(reportScores({ ...fullV2, testWriting: 0 }, 2)?.raw?.total).toBe(360);
  });

  it("prints raw skills that add up to the raw grand total, and compat skills within 0-25", () => {
    for (let t = 0; t <= 40; t += 5) {
      const result = reportScores({ ...fullV2, testWriting: t }, 2)!;
      expect(Object.values(result.raw!.skills).reduce((x, y) => x + y, 0)).toBe(result.raw!.total);
      expect(Math.max(...Object.values(result.skills))).toBeLessThanOrEqual(25);
    }
  });

  it("a v2 report's compat total stays on the same 0-100 scale PASS_MARK compares against", () => {
    // Half marks, a non-round raw total: certificates/hasPassed must still see 0-100.
    const result = reportScores({ ...fullV2, testWriting: 20, examWriting: 30 }, 2)!;
    expect(result.total).toBeGreaterThanOrEqual(0);
    expect(result.total).toBeLessThanOrEqual(100);
  });
});

describe("parseMark", () => {
  it("accepts blank, halves and a decimal comma", () => {
    expect(parseMark("", "mockTest", 1)).toEqual({ ok: true, value: null });
    expect(parseMark("6,5", "assignmentWriting", 1)).toEqual({ ok: true, value: 6.5 });
  });

  it("refuses marks over the column's maximum or odd fractions, max depending on version", () => {
    expect(parseMark("8", "assignmentWriting", 1).ok).toBe(false);
    expect(parseMark("15", "examWriting", 1).ok).toBe(true);
    expect(parseMark("15", "examWriting", 2).ok).toBe(true);
    expect(parseMark("60", "examWriting", 2).ok).toBe(true);
    expect(parseMark("60", "examWriting", 1).ok).toBe(false);
    expect(parseMark("41", "testWriting", 2).ok).toBe(false);
    expect(parseMark("40", "testWriting", 2).ok).toBe(true);
    expect(parseMark("11", "mockTest", 1).ok).toBe(false);
    expect(parseMark("6.3", "examWriting", 1).ok).toBe(false);
    expect(parseMark("-1", "examWriting", 1).ok).toBe(false);
  });
});

describe("sheetStatus", () => {
  it("flags a sent report whose marks have since changed (v1)", () => {
    const sent = reportScores(fullV1, 1)!;
    expect(sheetStatus(emptyMarks(), 1, null)).toBe("empty");
    expect(sheetStatus(fullV1, 1, null)).toBe("ready");
    expect(sheetStatus(fullV1, 1, sent)).toBe("sent");
    expect(sheetStatus({ ...fullV1, examWriting: 1 }, 1, sent)).toBe("changed");
    expect(sheetStatus({ ...fullV1, examWriting: null }, 1, sent)).toBe("incomplete");
  });

  it("flags a sent report whose marks have since changed (v2)", () => {
    const sent = reportScores(fullV2, 2)!;
    expect(sheetStatus(emptyMarks(), 2, null)).toBe("empty");
    expect(sheetStatus(fullV2, 2, null)).toBe("ready");
    expect(sheetStatus(fullV2, 2, sent)).toBe("sent");
    expect(sheetStatus({ ...fullV2, examWriting: 1 }, 2, sent)).toBe("changed");
    expect(sheetStatus({ ...fullV2, examWriting: null }, 2, sent)).toBe("incomplete");
  });
});
