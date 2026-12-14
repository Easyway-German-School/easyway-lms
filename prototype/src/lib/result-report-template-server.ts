import { prisma } from "@/lib/prisma";
import { parseResultReportTemplate, type ResultReportTemplate } from "@/lib/result-report-template";

/**
 * Split from result-report-template.ts because that file is imported by the
 * client-side editor page — pulling `prisma` in with it drags `node:async_hooks`
 * into the browser bundle and the build fails. Server-only code that needs the
 * stored row imports this file instead.
 */

/** The one stored row, same `CertificateTemplate` table as the certificate editor. */
export async function loadResultReportTemplate(): Promise<ResultReportTemplate> {
  const row = await prisma.certificateTemplate.findFirst({ where: { key: "result-report" } });
  return parseResultReportTemplate(row?.settings);
}
