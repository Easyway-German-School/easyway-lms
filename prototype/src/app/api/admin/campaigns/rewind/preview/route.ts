import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { getRewindData } from "@/lib/rewind";

/**
 * REMOTE VIEW for a single person's Wrap — read only, by design.
 *
 * Recomputes the SAME live data the student/tutor would see on /rewind right
 * now (not the frozen RewindEvent snapshot the campaign table's "View card"
 * button shows) — this is for the office to check what someone sees today,
 * not what they saw last time they opened it. Nothing here writes anything:
 * no RewindEvent, no notification, no cache row beyond whatever
 * getRewindData's own read path already touches. RewindExperience's own
 * `readOnly` prop is the other half of this — it also drops the Share/
 * Download buttons, which hit a self-service-only endpoint that would
 * otherwise generate the ADMIN's own card instead of this person's.
 *
 * tenantId is re-checked here rather than trusted from the client: a userId
 * in the query string is just a string until this confirms it actually
 * belongs to the requesting admin's own tenant.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const userId = new URL(request.url).searchParams.get("userId");
  if (!userId) return NextResponse.json({ error: "Missing userId" }, { status: 400 });

  const tenantId = gate.session.user.tenantId ?? null;
  const tenantFilter = tenantId ? { tenantId } : {};

  const [student, lecturer] = await Promise.all([
    prisma.student.findFirst({ where: { userId, user: tenantFilter }, select: { userId: true } }),
    prisma.lecturer.findFirst({ where: { userId, user: tenantFilter }, select: { userId: true } }),
  ]);
  const role: "student" | "tutor" | null = student ? "student" : lecturer ? "tutor" : null;
  if (!role) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const data = await getRewindData(userId, role);
  if (!data) return NextResponse.json({ error: "No rewind yet" }, { status: 404 });

  return NextResponse.json({ data });
}
