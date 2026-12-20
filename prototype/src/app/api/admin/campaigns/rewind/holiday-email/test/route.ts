import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { getRewindData } from "@/lib/rewind";
import { renderRewindHolidayEmail } from "@/lib/rewind-holiday-email";
import { sendEmail } from "@/lib/mailer";
import { avatarOrDefault, BACKGROUNDS } from "@/lib/avatar";

/**
 * A TEST SEND — one address, entirely separate from the real campaign.
 *
 * Sends immediately (not queued, not through notify()) to whatever address
 * the admin typed in, using one real student or tutor's actual card as the
 * sample content — so what lands in the inbox is exactly what a real
 * recipient would see, not a mock-up. Deliberately has no audience query, no
 * dedupeKey, and never touches the `Notification` table: running this a
 * hundred times changes nothing about who the real send below will reach.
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

  const tenantFilter = gate.session.user.tenantId ? { tenantId: gate.session.user.tenantId } : {};
  const sampleStudent = await prisma.student.findFirst({
    where: { user: { ...tenantFilter, analyticsOptOutAt: null } },
    select: { admission: true, avatar: true, user: { select: { id: true, name: true } } },
  });

  let sampleName: string | null = null;
  let photoUrl: string | null = null;
  let avatarColor: string | null = null;
  let data = null;
  if (sampleStudent) {
    sampleName = sampleStudent.user.name;
    const admission =
      sampleStudent.admission && typeof sampleStudent.admission === "object" && !Array.isArray(sampleStudent.admission)
        ? (sampleStudent.admission as Record<string, unknown>)
        : null;
    photoUrl = typeof admission?.photoUrl === "string" ? admission.photoUrl : null;
    avatarColor = BACKGROUNDS[avatarOrDefault(sampleStudent.avatar, sampleStudent.user.name ?? sampleStudent.user.id).bg];
    const rewind = await getRewindData(sampleStudent.user.id, "student");
    data = rewind && rewind.classesCount > 0 ? rewind : null;
  }

  const html = renderRewindHolidayEmail({ recipientName: sampleName, data, photoUrl, avatarColor });

  const result = await sendEmail({
    to,
    subject: "[TEST] Your EasyWay Wrap is ready",
    html,
    type: "rewind.holiday_campaign.test",
    identity: "support",
  });

  return NextResponse.json({ sent: result.ok, sampleName, error: result.ok ? null : result.error });
}
