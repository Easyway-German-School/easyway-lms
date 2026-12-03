import { PDFDocument, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { HAIRLINE, INK, MUTED, RED, SCHOOL_CONTACT, embedBrandArt, isEasywayBrand } from "@/lib/pdf-brand";
import {
  coursePeriod,
  REPORT_ROWS,
  REPORT_SKILL_MAX,
  verdictFor,
  type ResultReportData,
} from "@/lib/score-sheet";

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

/**
 * pdf-lib's built-in fonts cover Western European letters only and THROW on
 * anything else. Names here carry Yoruba and Igbo under-dots, so a letter the
 * font cannot draw falls back to its plain form instead of killing the file.
 */
export function printable(text: string, font: PDFFont): string {
  const can = (value: string) => {
    try {
      font.encodeText(value);
      return true;
    } catch {
      return false;
    }
  };
  return Array.from(text.normalize("NFC"), (char) => {
    if (can(char)) return char;
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "");
    return plain && can(plain) ? plain : "";
  }).join("");
}

function drawReport(page: PDFPage, fonts: Fonts, report: ResultReportData, school: string, mark: PDFImage | null) {
  const { regular, bold } = fonts;
  const text = (value: string, x: number, y: number, size: number, font = regular, color = INK) =>
    page.drawText(printable(value, font), { x, y, size, font, color });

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
  const nameWidth = regular.widthOfTextAtSize(printable(report.studentName, regular), maxName);
  text(report.studentName, LEFT, y, nameWidth > WIDTH ? (maxName * WIDTH) / nameWidth : maxName);
  y -= 48;
  text("Ergebnisse", LEFT, y, 18);
  y -= 46;

  // Table.
  const columns = [WIDTH * 0.38, WIDTH * 0.31, WIDTH * 0.31];
  const rowHeight = 25;
  const rows: Array<{ cells: [string, string, string]; strong?: boolean }> = [
    { cells: ["", "erreichte Punktzahl", "maximale Punktzahl"] },
    ...REPORT_ROWS.map(({ skill, label }) => ({
      cells: [label, String(report.skills[skill]), String(REPORT_SKILL_MAX)] as [string, string, string],
    })),
    {
      cells: ["GESAMTPUNKTZAHL", String(report.total), String(REPORT_SKILL_MAX * REPORT_ROWS.length)],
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
  const verdict = verdictFor(report.passed);
  text("=", LEFT, y, 20);
  const verdictX = LEFT + 22;
  text(verdict, verdictX, y, 20, bold);
  page.drawLine({
    start: { x: verdictX, y: y - 4 },
    end: { x: verdictX + bold.widthOfTextAtSize(verdict, 20), y: y - 4 },
    thickness: 1.2,
    color: INK,
  });

  if (report.studentCode) text(`Student ID: ${report.studentCode}`, LEFT, 92, 9.5, regular, MUTED);
  if (mark) {
    page.drawLine({ start: { x: LEFT, y: 78 }, end: { x: LEFT + WIDTH, y: 78 }, thickness: 0.8, color: HAIRLINE });
    text(`${SCHOOL_CONTACT.phones}   |   ${SCHOOL_CONTACT.email}`, LEFT, 62, 9, regular, MUTED);
    text(SCHOOL_CONTACT.website, LEFT, 49, 9, regular, MUTED);
  }
}

export async function buildResultReportPdf(
  reports: ResultReportData[],
  options: { schoolName?: string | null } = {},
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.TimesRoman),
    bold: await doc.embedFont(StandardFonts.TimesRomanBold),
  };
  // The logo and contact block are Easyway's own; another school gets neither.
  const easyway = isEasywayBrand(options.schoolName);
  const mark = easyway ? (await embedBrandArt(doc)).mark : null;
  const school = options.schoolName?.trim() || "Easyway German Language School";

  for (const report of reports) {
    drawReport(doc.addPage(PAGE), fonts, report, school, mark);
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
