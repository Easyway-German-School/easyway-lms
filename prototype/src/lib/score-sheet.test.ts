import { describe, expect, it } from "vitest";
import { emptyMarks, parseMark, reportScores, sheetStatus, type Marks } from "@/lib/score-sheet";
import { courseworkAverage } from "@/lib/grading";

const full: Marks = {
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

describe("reportScores", () => {
  it("gives 25 per skill and 100 for full marks", () => {
    expect(reportScores(full)).toEqual({
      skills: { reading: 25, listening: 25, writing: 25, speaking: 25 },
      total: 100,
      passed: true,
    });
  });

  it("waits for all nine marks — a blank is not a zero", () => {
    expect(reportScores({ ...full, mockTest: null })).toBeNull();
    expect(reportScores({ ...full, mockTest: 0 })?.total).toBe(90);
  });

  it("always prints four skills that add up to the rounded gradebook total", () => {
    for (let test = 0; test <= 10; test += 0.5) {
      for (let a = 0; a <= 7.5; a += 0.5) {
        const result = reportScores({ ...full, mockTest: test, assignmentReading: a, examSpeaking: 7.5 })!;
        // 100, less the assignment, test and exam marks being varied.
        expect(result.total).toBe(Math.round(100 - 7.5 + a - 10 + test - 7.5));
        expect(Object.values(result.skills).reduce((x, y) => x + y, 0)).toBe(result.total);
        expect(Math.max(...Object.values(result.skills))).toBeLessThanOrEqual(25);
      }
    }
  });

  it("agrees with the average the certificate computes from the mirrored marks", () => {
    const result = reportScores({ ...full, mockTest: 3.5, examReading: 4, assignmentSpeaking: 2.5 })!;
    const mirrored = Object.entries(result.skills).map(([type, score]) => ({ type, score: score * 4 }));
    // A stray online quiz must not drag the official result away from the report.
    expect(courseworkAverage([...mirrored, { type: "quiz", score: 0 }])).toBe(result.total);
  });
});

describe("parseMark", () => {
  it("accepts blank, halves and a decimal comma", () => {
    expect(parseMark("", "mockTest")).toEqual({ ok: true, value: null });
    expect(parseMark("6,5", "assignmentWriting")).toEqual({ ok: true, value: 6.5 });
  });

  it("refuses marks over the column's maximum or odd fractions", () => {
    expect(parseMark("8", "assignmentWriting").ok).toBe(false);
    expect(parseMark("15", "examWriting").ok).toBe(true);
    expect(parseMark("11", "mockTest").ok).toBe(false);
    expect(parseMark("6.3", "examWriting").ok).toBe(false);
    expect(parseMark("-1", "examWriting").ok).toBe(false);
  });
});

describe("sheetStatus", () => {
  it("flags a sent report whose marks have since changed", () => {
    const sent = reportScores(full)!;
    expect(sheetStatus(emptyMarks(), null)).toBe("empty");
    expect(sheetStatus(full, null)).toBe("ready");
    expect(sheetStatus(full, sent)).toBe("sent");
    expect(sheetStatus({ ...full, examWriting: 1 }, sent)).toBe("changed");
    expect(sheetStatus({ ...full, examWriting: null }, sent)).toBe("incomplete");
  });
});
