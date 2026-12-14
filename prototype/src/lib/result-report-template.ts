/**
 * Everything the result report PDF says that is not a fact about the student.
 *
 * The result report (src/lib/result-report-pdf.ts) used to hardcode every
 * label on it — "Ergebnisse", the two score-column headings, the verdict
 * wording, whether the office's stamp shows up on it at all. The certificate
 * got an editor for exactly this reason (src/lib/certificate-template.ts);
 * the result report never did, so a wording change here meant a code change
 * and a deploy while the certificate's equivalent took the office thirty
 * seconds. This is that same pattern, cut down to what the result sheet
 * actually prints.
 *
 * Reuses the CertificateTemplate's storage model (prisma `CertificateTemplate`,
 * keyed by `key` — see that model's own comment: "today there is one,
 * 'default'", reserved for exactly this) with `key: "result-report"`, rather
 * than a new table for one more JSON blob.
 */

import { prisma } from "@/lib/prisma";

export type ResultReportTemplate = {
  /** Printed above the score table, e.g. "Ergebnisse" or "Results". */
  sectionTitle: string;
  /** The two score-column headings. */
  scoreColumnLabel: string;
  maxColumnLabel: string;
  /** The final row's label, e.g. "GESAMTPUNKTZAHL" or "TOTAL". */
  totalRowLabel: string;
  /** The verdict word for a pass / a fail. */
  passLabel: string;
  failLabel: string;
  /** A line printed under the verdict. Blank hides it. */
  footerNote: string;

  accentColor: string;
  /** The office's own ink stamp, over the verdict. Blank hides it. */
  stampUrl: string;
  showStamp: boolean;
};

const BOOLEAN_FIELDS: Array<keyof ResultReportTemplate> = ["showStamp"];

/** Blank is a real choice for these — everything else falls back to the default. */
const BLANK_IS_MEANINGFUL: Array<keyof ResultReportTemplate> = ["footerNote"];

export const DEFAULT_RESULT_REPORT_TEMPLATE: ResultReportTemplate = {
  sectionTitle: "Ergebnisse",
  scoreColumnLabel: "erreichte Punktzahl",
  maxColumnLabel: "maximale Punktzahl",
  totalRowLabel: "GESAMTPUNKTZAHL",
  passLabel: "Bestanden",
  failLabel: "Nicht bestanden",
  footerNote: "",

  accentColor: "#D81E22",
  stampUrl: "/brand/principal-stamp.png",
  showStamp: true,
};

/** The one stored row, same `CertificateTemplate` table as the certificate editor. */
export async function loadResultReportTemplate(): Promise<ResultReportTemplate> {
  const row = await prisma.certificateTemplate.findFirst({ where: { key: "result-report" } });
  return parseResultReportTemplate(row?.settings);
}

/**
 * Merged over the defaults, field by field — same rule as
 * `parseCertificateTemplate`, and for the same reason: a stored row that
 * predates a new field, or one somebody cleared, still renders a complete
 * document rather than a report with a hole in it.
 */
export function parseResultReportTemplate(raw: unknown): ResultReportTemplate {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_RESULT_REPORT_TEMPLATE };

  for (const key of Object.keys(DEFAULT_RESULT_REPORT_TEMPLATE) as Array<keyof ResultReportTemplate>) {
    const value = source[key];
    if (BOOLEAN_FIELDS.includes(key)) {
      if (typeof value === "boolean") (out[key] as boolean) = value;
      continue;
    }
    if (typeof value !== "string") continue;
    if (value === "" && !BLANK_IS_MEANINGFUL.includes(key)) continue;
    (out[key] as string) = value;
  }

  return out;
}
