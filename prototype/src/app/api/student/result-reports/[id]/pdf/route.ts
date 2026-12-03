import { NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readReport } from "@/lib/score-sheet-server";
import { schoolNameFor } from "@/lib/score-sheet-access";
import { buildResultReportPdf, pdfResponse, reportFileName } from "@/lib/result-report-pdf";

/** One of the signed-in student's own sent reports, as a PDF. */
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const sheet = await prisma.scoreSheet.findFirst({
    where: { id, student: { userId: session.user.id }, reportSentAt: { not: null } },
    select: { report: true },
  });
  const report = readReport(sheet?.report);
  if (!report) return NextResponse.json({ error: "Result report not found" }, { status: 404 });

  const bytes = await buildResultReportPdf([report], { schoolName: await schoolNameFor(session.user.id) });
  return pdfResponse(bytes, reportFileName([report]));
}
