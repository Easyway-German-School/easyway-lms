import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { buildResultReportPdf, composeForPdf } from "@/lib/result-report-pdf";

let font: PDFFont;
beforeAll(async () => {
  font = await (await PDFDocument.create()).embedFont(StandardFonts.TimesRoman);
});

const kinds = (text: string) => composeForPdf(text, font).marks.map((mark) => `${mark.at}:${mark.kind}`);

describe("names on the result PDF", () => {
  it("keeps every letter and draws the under-dots", () => {
    const name = "Adébáyọ̀ Ọláwálé";
    expect(composeForPdf(name, font).plain).toBe("Adébáyò Oláwálé");
    expect(kinds(name)).toEqual(["6:dot-below", "8:dot-below"]);
  });

  it("handles dotted letters typed either way", () => {
    expect(kinds("Ṣẹ̀gun")).toEqual(["0:dot-below", "1:dot-below"]);
    expect(kinds("Ṣẹ̀gun".normalize("NFD"))).toEqual(["0:dot-below", "1:dot-below"]);
  });

  it("draws tone marks the font has no letter for", () => {
    expect(composeForPdf("Ǹkechi ṅ", font).plain).toBe("Nkechi n");
    expect(kinds("Ǹkechi ṅ")).toEqual(["0:grave", "7:dot-above"]);
  });

  it("leaves ordinary and German letters alone", () => {
    expect(composeForPdf("Jürgen HÖREN", font)).toEqual({ plain: "Jürgen HÖREN", marks: [] });
  });

  it("never loses a hooked letter, and builds the file", async () => {
    expect(composeForPdf("Ɗan Ɓala", font).plain).toBe("Dan Bala");
    const bytes = await buildResultReportPdf([
      {
        studentName: "Ọmọ́táyọ̀ Ṣóyínká",
        studentCode: null,
        level: "A1",
        courseStart: null,
        courseEnd: null,
        skills: { reading: 20, listening: 20, writing: 20, speaking: 20 },
        total: 80,
        passed: true,
        scoringVersion: 1,
      },
    ]);
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
