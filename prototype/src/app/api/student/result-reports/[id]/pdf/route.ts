import { NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readReport } from "@/lib/score-sheet-server";
import { schoolNameFor } from "@/lib/score-sheet-access";
import { buildResultReportPdf, pdfResponse, reportFileName } from "@/lib/result-report-pdf";
import { loadResultReportTemplate } from "@/lib/result-report-template-server";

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

  try {
    const [schoolName, template] = await Promise.all([
      schoolNameFor(session.user.id),
      loadResultReportTemplate(),
    ]);
    const bytes = await buildResultReportPdf([report], { schoolName, template });
    return pdfResponse(bytes, reportFileName([report]));
  } catch (error) {
    // A plain <a href> download link has no error handler on the client — if
    // this threw uncaught, Next would render its generic HTML error page and
    // a mobile browser expecting a PDF would just report "download failed"
    // with nothing for the student to act on. A clear JSON error at least
    // shows up as readable text instead of a silent failure.
    console.error("Could not build result report PDF", id, error);
    return NextResponse.json({ error: "Could not generate your result report PDF. Please try again." }, { status: 500 });
  }
}
