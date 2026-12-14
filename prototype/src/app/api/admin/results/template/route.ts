import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireCapability } from "@/lib/admin-roles";
import { parseResultReportTemplate } from "@/lib/result-report-template";

export const dynamic = "force-dynamic";

/**
 * The wording and stamp on every result report PDF — the result-report
 * equivalent of /api/admin/certificates/template.
 *
 * Gated on `exams`, the same capability score-sheet-access.ts's `adminReach`
 * uses: results are a gradebook thing, not a student-records thing the way a
 * certificate is.
 */

const KEY = "result-report";

async function loadRow() {
  return prisma.certificateTemplate.findFirst({ where: { key: KEY } });
}

export async function GET() {
  const gate = await requireCapability("exams");
  if (!gate.ok) return gate.response;

  const row = await loadRow();

  return NextResponse.json({
    template: parseResultReportTemplate(row?.settings),
    updatedAt: row?.updatedAt?.toISOString() ?? null,
    updatedBy: row?.updatedBy ?? null,
    customised: Boolean(row),
  });
}

export async function PUT(request: Request) {
  const gate = await requireCapability("exams");
  if (!gate.ok) return gate.response;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "A template object is required" }, { status: 400 });
  }

  const template = parseResultReportTemplate((body as { template?: unknown }).template ?? body);

  const existing = await loadRow();
  const row = existing
    ? await prisma.certificateTemplate.update({
        where: { id: existing.id },
        data: { settings: template, updatedBy: gate.admin.email },
      })
    : await prisma.certificateTemplate.create({
        data: { key: KEY, settings: template, updatedBy: gate.admin.email },
      });

  return NextResponse.json({
    template,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
    customised: true,
  });
}

/** Reset to the built-in wording. */
export async function DELETE() {
  const gate = await requireCapability("exams");
  if (!gate.ok) return gate.response;

  const existing = await loadRow();
  if (existing) {
    await prisma.certificateTemplate.delete({ where: { id: existing.id } });
  }

  return NextResponse.json({ template: parseResultReportTemplate(null), customised: false });
}
