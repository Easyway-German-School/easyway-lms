import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { HAIRLINE, INK, MUTED, RED, SCHOOL_CONTACT, embedBrandArt, isEasywayBrand, type BrandArt } from "@/lib/pdf-brand";
import {
  coursePeriod,
  REPORT_ROWS,
  REPORT_SKILL_MAX,
  type ResultReportData,
} from "@/lib/score-sheet";
import { DEFAULT_RESULT_REPORT_TEMPLATE, type ResultReportTemplate } from "@/lib/result-report-template";

/** #rrggbb -> pdf-lib's 0-1 rgb(), falling back to the house red on anything unparsable. */
function hexColor(hex: string) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const value = match ? match[1] : "D81E22";
  const channel = (offset: number) => parseInt(value.slice(offset, offset + 2), 16) / 255;
  return rgb(channel(0), channel(2), channel(4));
}

/**
 * The result report as a PDF, laid out like the school's own sheet: level,
 * course dates, name, "Ergebnisse", the four-skill table and the verdict, under
 * the school's letterhead. One page per student, so a whole class downloads as
 * one file.
 *
 * This is a RESULT, not a certificate: no seal, no frame, no serial.
 */

const PAGE: [number, number] = [595.28, 841.89]; // A4
const LEFT = 72;
const WIDTH = PAGE[0] - LEFT * 2;

type Fonts = { regular: PDFFont; bold: PDFFont };

/** Marks the built-in font has no letter for, so they are drawn on by hand. */
const DRAWN_MARKS = {
  "̣": "dot-below",
  "̩": "line-below",
  "̇": "dot-above",
  "̀": "grave",
  "́": "acute",
  "̄": "macron",
} as const;

/** Hausa hooked letters have no mark to separate out; keep the letter itself. */
const HOOKED: Record<string, string> = { "ɓ": "b", "ɗ": "d", "ƙ": "k", "Ɓ": "B", "Ɗ": "D", "Ƙ": "K" };

export type DrawnMark = {
  /** Position in `plain` of the letter the mark belongs to. */
  at: number;
  kind: (typeof DRAWN_MARKS)[keyof typeof DRAWN_MARKS];
  /** The letter reaches cap height, so a mark above it has to sit higher. */
  tall: boolean;
};

/**
 * pdf-lib's built-in fonts cover Western European letters only and THROW on
 * anything else. Names here carry Yoruba and Igbo letters such as ọ, ẹ, ṣ and
 * ǹ, so each is split into a letter the font does have plus the marks to draw
 * on it. A name has to print the way it is spelt.
 */
export function composeForPdf(text: string, font: PDFFont): { plain: string; marks: DrawnMark[] } {
  const has = (value: string) => {
    if (Array.from(value).length !== 1) return false;
    try {
      font.encodeText(value);
      return true;
    } catch {
      return false;
    }
  };
  let plain = "";
  const marks: DrawnMark[] = [];

  for (const cluster of text.normalize("NFD").match(/\P{M}\p{M}*/gu) ?? []) {
    const whole = cluster.normalize("NFC");
    if (has(whole)) {
      plain += whole;
      continue;
    }
    const [first, ...rest] = Array.from(cluster);
    const base = HOOKED[first] ?? first;
    if (!has(base)) continue;

    let letter = base;
    const left: string[] = [];
    for (const mark of rest) {
      // Prefer the font's own accented letter (ò, é) and draw only what is left.
      const joined = (letter + mark).normalize("NFC");
      if (has(joined)) letter = joined;
      else left.push(mark);
    }
    for (const mark of left) {
      const kind = DRAWN_MARKS[mark as keyof typeof DRAWN_MARKS];
      if (kind) marks.push({ at: plain.length, kind, tall: /[A-Zbdfhklt]/.test(base) });
    }
    plain += letter;
  }

  return { plain, marks };
}

type TextStyle = { x: number; y: number; size: number; font: PDFFont; color: typeof INK };

function drawText(page: PDFPage, value: string, { x, y, size, font, color }: TextStyle): void {
  const { plain, marks } = composeForPdf(value, font);
  page.drawText(plain, { x, y, size, font, color });

  // Measured a letter at a time: drawText does not kern, but measuring a whole
  // string would, and the marks would drift off their letters.
  const width = (letter: string) => font.widthOfTextAtSize(letter, size);
  for (const mark of marks) {
    let left = x;
    for (let i = 0; i < mark.at; i++) left += width(plain[i]);
    const middle = left + width(plain[mark.at]) / 2;
    const top = y + size * (mark.tall ? 0.74 : 0.52);
    const dot = (atY: number) => page.drawCircle({ x: middle, y: atY, size: size * 0.052, color });
    const stroke = (x1: number, y1: number, x2: number, y2: number) =>
      page.drawLine({
        start: { x: middle + size * x1, y: y1 },
        end: { x: middle + size * x2, y: y2 },
        thickness: size * 0.055,
        color,
      });

    if (mark.kind === "dot-below") dot(y - size * 0.16);
    else if (mark.kind === "line-below") stroke(0, y - size * 0.07, 0, y - size * 0.21);
    else if (mark.kind === "dot-above") dot(top + size * 0.08);
    else if (mark.kind === "grave") stroke(-0.11, top + size * 0.17, 0.02, top + size * 0.04);
    else if (mark.kind === "acute") stroke(-0.02, top + size * 0.04, 0.11, top + size * 0.17);
    else stroke(-0.12, top + size * 0.1, 0.12, top + size * 0.1);
  }
}

function drawReport(
  page: PDFPage,
  fonts: Fonts,
  report: ResultReportData,
  school: string,
  mark: PDFImage | null,
  stamp: PDFImage | null,
  template: ResultReportTemplate,
) {
  const { regular, bold } = fonts;
  const text = (value: string, x: number, y: number, size: number, font = regular, color = INK) =>
    drawText(page, value, { x, y, size, font, color });

  let y = PAGE[1] - 72;

  // Letterhead.
  let textX = LEFT;
  if (mark) {
    const h = 46;
    const w = (mark.width / mark.height) * h;
    page.drawImage(mark, { x: LEFT, y: y - 28, width: w, height: h });
    textX = LEFT + w + 12;
  }
  text(school, textX, y, 17, bold, mark ? RED : INK);
  if (mark) text(SCHOOL_CONTACT.addressShort, textX, y - 17, 9.5, regular, MUTED);
  y -= 48;
  page.drawLine({ start: { x: LEFT, y }, end: { x: LEFT + WIDTH, y }, thickness: 0.8, color: HAIRLINE });

  y -= 54;
  text(report.level, LEFT, y, 22);
  y -= 48;
  const period = coursePeriod(report);
  if (period) {
    text(period, LEFT, y, 18);
    y -= 48;
  }
  const maxName = 18;
  const nameWidth = regular.widthOfTextAtSize(composeForPdf(report.studentName, regular).plain, maxName);
  text(report.studentName, LEFT, y, nameWidth > WIDTH ? (maxName * WIDTH) / nameWidth : maxName);
  y -= 48;
  const accent = hexColor(template.accentColor);
  text(template.sectionTitle, LEFT, y, 18, bold, accent);
  page.drawLine({ start: { x: LEFT, y: y - 10 }, end: { x: LEFT + 46, y: y - 10 }, thickness: 2, color: accent });
  y -= 46;

  // Table. v2 reports print their own literal /100-per-skill, /400-grand-total
  // figures; v1 (frozen, historical) prints the /25-per-skill, /100 it always has.
  const skillMax = report.raw ? report.raw.maxTotal / REPORT_ROWS.length : REPORT_SKILL_MAX;
  const grandMax = report.raw ? report.raw.maxTotal : REPORT_SKILL_MAX * REPORT_ROWS.length;
  const columns = [WIDTH * 0.38, WIDTH * 0.31, WIDTH * 0.31];
  const rowHeight = 25;
  const rows: Array<{ cells: [string, string, string]; strong?: boolean }> = [
    { cells: ["", template.scoreColumnLabel, template.maxColumnLabel] },
    ...REPORT_ROWS.map(({ skill, label }) => ({
      cells: [label, String(report.raw ? report.raw.skills[skill] : report.skills[skill]), String(skillMax)] as [string, string, string],
    })),
    {
      cells: [template.totalRowLabel, String(report.raw ? report.raw.total : report.total), String(grandMax)],
      strong: true,
    },
  ];
  for (const row of rows) {
    let x = LEFT;
    row.cells.forEach((value, index) => {
      page.drawRectangle({ x, y: y - rowHeight, width: columns[index], height: rowHeight, borderColor: INK, borderWidth: 0.9 });
      text(value, x + 8, y - 17, 12, row.strong ? bold : regular);
      x += columns[index];
    });
    y -= rowHeight;
  }

  y -= 58;
  const verdict = report.passed ? template.passLabel : template.failLabel;
  text("=", LEFT, y, 20);
  const verdictX = LEFT + 22;
  text(verdict, verdictX, y, 20, bold, report.passed ? accent : INK);
  page.drawLine({
    start: { x: verdictX, y: y - 4 },
    end: { x: verdictX + bold.widthOfTextAtSize(verdict, 20), y: y - 4 },
    thickness: 1.2,
    color: INK,
  });

  // The office's own ink stamp, over the verdict the way it lands on a printed
  // sheet — not a decoration bolted on separately from what it is stamping.
  if (stamp && template.showStamp) {
    const stampW = 118;
    const stampH = (stamp.height / stamp.width) * stampW;
    page.drawImage(stamp, {
      x: verdictX + bold.widthOfTextAtSize(verdict, 20) + 18,
      y: y - stampH + 24,
      width: stampW,
      height: stampH,
      opacity: 0.92,
    });
  }

  if (template.footerNote) {
    y -= 32;
    text(template.footerNote, LEFT, y, 9.5, regular, MUTED);
  }

  if (report.studentCode) text(`Student ID: ${report.studentCode}`, LEFT, 92, 9.5, regular, MUTED);
  if (mark) {
    page.drawLine({ start: { x: LEFT, y: 78 }, end: { x: LEFT + WIDTH, y: 78 }, thickness: 0.8, color: HAIRLINE });
    text(`${SCHOOL_CONTACT.phones}   |   ${SCHOOL_CONTACT.email}`, LEFT, 62, 9, regular, MUTED);
    text(SCHOOL_CONTACT.website, LEFT, 49, 9, regular, MUTED);
  }
}

export async function buildResultReportPdf(
  reports: ResultReportData[],
  options: { schoolName?: string | null; template?: ResultReportTemplate } = {},
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.TimesRoman),
    bold: await doc.embedFont(StandardFonts.TimesRomanBold),
  };
  // The logo, contact block and stamp are Easyway's own; another school gets none of them.
  const easyway = isEasywayBrand(options.schoolName);
  const art: BrandArt | null = easyway ? await embedBrandArt(doc) : null;
  const school = options.schoolName?.trim() || "Easyway German Language School";
  const template = options.template ?? DEFAULT_RESULT_REPORT_TEMPLATE;

  for (const report of reports) {
    drawReport(doc.addPage(PAGE), fonts, report, school, art?.mark ?? null, art?.stamp ?? null, template);
  }
  doc.setTitle(
    reports.length === 1 ? `${reports[0].level} result - ${reports[0].studentName}` : "Result reports",
  );
  return Buffer.from(await doc.save());
}

/** A file name safe for a Content-Disposition header. */
export function reportFileName(reports: ResultReportData[]): string {
  const clean = (value: string) =>
    value.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return reports.length === 1
    ? `${clean(reports[0].level)}-result-${clean(reports[0].studentName) || "student"}.pdf`
    : `result-reports-${reports.length}-students.pdf`;
}

export function pdfResponse(bytes: Buffer, fileName: string): Response {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
