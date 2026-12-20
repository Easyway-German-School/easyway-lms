import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { getRewindData } from "@/lib/rewind";
import { renderRewindHolidayEmail } from "@/lib/rewind-holiday-email";
import { sendEmail } from "@/lib/mailer";

/**
 * A TEST SEND — one address, entirely separate from the real campaign.
 *
 * Sends immediately (not queued, not through notify()) to whatever address
 * the admin typed in, using one real student or tutor's actual card as the
 * sample content — so what lands in the inbox is exactly what a real
 * recipient would see, not a mock-up. `role` picks which: the office needs to
 * see both variants (they're visibly different palettes now) before trusting
 * either send. Deliberately has no audience query, no dedupeKey, and never
 * touches the `Notification` table: running this a hundred times changes
 * nothing about who the real send below will reach.
 */

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const body = await request.json().catch(() => ({}));
  const to = typeof body.email === "string" ? body.email.trim() : "";
  if (!EMAIL_RE.test(to)) {
    return NextResponse.json({ error: "That doesn't look like an email address" }, { status: 400 });
  }
  const role: "student" | "tutor" = body.role === "tutor" ? "tutor" : "student";

  const tenantFilter = gate.session.user.tenantId ? { tenantId: gate.session.user.tenantId } : {};
  const sampleUser =
    role === "tutor"
      ? await prisma.lecturer.findFirst({
          where: { user: { ...tenantFilter, analyticsOptOutAt: null } },
          select: { user: { select: { id: true, name: true } } },
        })
      : await prisma.student.findFirst({
          where: { user: { ...tenantFilter, analyticsOptOutAt: null } },
          select: { user: { select: { id: true, name: true } } },
        });

  let sampleName: string | null = null;
  let data = null;
  if (sampleUser) {
    sampleName = sampleUser.user.name;
    const rewind = await getRewindData(sampleUser.user.id, role);
    data = rewind && rewind.classesCount > 0 ? rewind : null;
  }

  const html = renderRewindHolidayEmail({
    recipientName: sampleName,
    data,
    photoUrl: data?.photoUrl ?? null,
    avatarColor: data?.avatarColor ?? null,
    role,
  });

  const result = await sendEmail({
    to,
    subject: `[TEST] Your EasyWay Wrap is ready (${role})`,
    html,
    type: "rewind.holiday_campaign.test",
    identity: "support",
  });

  return NextResponse.json({ sent: result.ok, sampleName, error: result.ok ? null : result.error });
}
