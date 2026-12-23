import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { getRewindData } from "@/lib/rewind";
import { renderRewindShareNudgeEmail } from "@/lib/rewind-share-nudge-email";
import { sendEmail } from "@/lib/mailer";

/**
 * A TEST SEND for the share nudge — same shape as the holiday campaign's own
 * test route, one address, sent immediately, never touching Notification or
 * dedupeKey. Unlike that route, there is no no-card fallback here: this
 * design's entire point is one real, flattering stat (see
 * rewind-share-nudge-email.ts), so a test send looks for the first real
 * student/tutor who actually has a card rather than rendering the test
 * account's own (which, this early in the account's life, usually has none).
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
  const candidates =
    role === "tutor"
      ? await prisma.lecturer.findMany({
          where: { user: { ...tenantFilter, analyticsOptOutAt: null } },
          select: { user: { select: { id: true, name: true } } },
          take: 25,
        })
      : await prisma.student.findMany({
          where: { user: { ...tenantFilter, analyticsOptOutAt: null } },
          select: { user: { select: { id: true, name: true } } },
          take: 25,
        });

  let sampleName: string | null = null;
  let subject = "";
  let html: string | null = null;
  for (const candidate of candidates) {
    const data = await getRewindData(candidate.user.id, role);
    if (!data || data.classesCount === 0) continue;
    sampleName = candidate.user.name;
    ({ subject, html } = renderRewindShareNudgeEmail({ recipientName: sampleName, data }));
    break;
  }

  if (!html) {
    return NextResponse.json({ error: `No ${role} with a real card to sample yet` }, { status: 400 });
  }

  const result = await sendEmail({
    to,
    subject: `[TEST] ${subject}`,
    html,
    type: "rewind.share_nudge_campaign.test",
    identity: "support",
  });

  return NextResponse.json({ sent: result.ok, sampleName, error: result.ok ? null : result.error });
}
