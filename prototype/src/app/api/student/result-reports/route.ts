import { NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readReport } from "@/lib/score-sheet-server";

/** The signed-in student's own result reports: only the ones that were sent. */
export const dynamic = "force-dynamic";

export async function GET() {
  const session = await requireAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sheets = await prisma.scoreSheet.findMany({
    where: { student: { userId: session.user.id }, reportSentAt: { not: null } },
    orderBy: { reportSentAt: "desc" },
    select: { id: true, report: true, reportSentAt: true, reportSeenAt: true },
  });

  return NextResponse.json({
    reports: sheets.flatMap((sheet) => {
      const report = readReport(sheet.report);
      if (!report) return [];
      return [{ id: sheet.id, sentAt: sheet.reportSentAt!.toISOString(), seen: Boolean(sheet.reportSeenAt), report }];
    }),
  });
}

/** Becca has been seen or dismissed for this report. */
export async function PATCH(request: Request) {
  const session = await requireAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "Report id required" }, { status: 400 });

  const sheet = await prisma.scoreSheet.findFirst({
    where: { id, student: { userId: session.user.id } },
    select: { id: true },
  });
  if (!sheet) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.scoreSheet.update({ where: { id: sheet.id }, data: { reportSeenAt: new Date() } });
  return NextResponse.json({ ok: true });
}
