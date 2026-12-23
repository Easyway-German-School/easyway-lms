import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { renderRewindShareNudgeEmail } from "@/lib/rewind-share-nudge-email";
import {
  collectRewindCampaignRecipients,
  parseRewindCampaignScope,
  rewindCardFor,
  userIdsWhoHaveShared,
  type RewindCampaignScope,
} from "@/lib/rewind-campaign-audience";
import { KIND, notify } from "@/lib/notify";

/**
 * THE SHARE NUDGE — a second, deliberately different send, for whoever has
 * NOT shared their card yet.
 *
 * The holiday send (../holiday-email/route.ts) reached everyone; what it did
 * not do was turn opens into shares — see rewind-share-nudge-email.ts for the
 * actual design reasoning. This route's whole job is the audience: resending
 * the holiday email to someone who already shared would be noise at best and
 * an odd "didn't you already do this?" at worst, so anyone with a "shared"
 * RewindEvent is excluded outright, same as a no-card person is excluded
 * below — a flattering stat is the entire mechanism, and there is nothing
 * honest to say to someone who has none.
 *
 * Same scope/dedupeKey/preview shape as the holiday route on purpose — the
 * office already knows how that panel works, and the two sends should not
 * require learning a second pattern.
 */

export const dynamic = "force-dynamic";

const SEND_CHUNK = 20;

function dedupeKeyFor(scope: RewindCampaignScope): string {
  return `rewind-share-nudge-${scope}-${new Date().getFullYear()}`;
}

async function withCards<T extends { userId: string; name: string | null; role: "student" | "tutor" }>(
  people: T[],
) {
  const out: Array<{ person: T; subject: string; html: string }> = [];
  for (let offset = 0; offset < people.length; offset += SEND_CHUNK) {
    const batch = people.slice(offset, offset + SEND_CHUNK);
    const built = await Promise.all(
      batch.map(async (person) => {
        const data = await rewindCardFor(person);
        if (!data) return null;
        const { subject, html } = renderRewindShareNudgeEmail({ recipientName: person.name, data });
        return { person, subject, html };
      }),
    );
    for (const row of built) if (row) out.push(row);
  }
  return out;
}

export async function GET(request: Request) {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const tenantId = gate.session.user.tenantId ?? null;
  const scope = parseRewindCampaignScope(new URL(request.url).searchParams.get("scope"));

  const [everyone, shared, alreadySentCount] = await Promise.all([
    collectRewindCampaignRecipients(tenantId, scope),
    userIdsWhoHaveShared(tenantId),
    prisma.notification.count({ where: { kind: KIND.rewindShareNudge, dedupeKey: dedupeKeyFor(scope) } }),
  ]);
  const notYetShared = everyone.filter((p) => !p.optedOut && !shared.has(p.userId));

  // The preview has to be someone with an actual card, same reason the send
  // itself skips anyone cardless — a preview with no stat to show would lie
  // about what this campaign is.
  let previewHtml: string | null = null;
  let previewName: string | null = null;
  for (const candidate of notYetShared) {
    const data = await rewindCardFor(candidate);
    if (!data) continue;
    previewHtml = renderRewindShareNudgeEmail({ recipientName: candidate.name, data }).html;
    previewName = candidate.name;
    break;
  }

  return NextResponse.json({
    audienceCount: notYetShared.length,
    studentCount: notYetShared.filter((p) => p.role === "student").length,
    tutorCount: notYetShared.filter((p) => p.role === "tutor").length,
    previewHtml,
    previewName,
    alreadySent: alreadySentCount > 0,
    alreadySentCount,
  });
}

export async function POST(request: Request) {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const tenantId = gate.session.user.tenantId ?? null;
  const scope = parseRewindCampaignScope(new URL(request.url).searchParams.get("scope"));

  const [everyone, shared] = await Promise.all([
    collectRewindCampaignRecipients(tenantId, scope),
    userIdsWhoHaveShared(tenantId),
  ]);
  const notYetShared = everyone.filter((p) => !p.optedOut && !shared.has(p.userId));
  if (notYetShared.length === 0) return NextResponse.json({ queued: 0, skipped: 0 });

  // Only people a real, flattering card could be built for actually get
  // queued — the subject line itself needs that stat, so there is no
  // sensible fallback send for anyone it couldn't be built for.
  const withCard = await withCards(notYetShared);
  if (withCard.length === 0) return NextResponse.json({ queued: 0, skipped: notYetShared.length });

  const htmlByUserId = new Map(withCard.map((row) => [row.person.userId, row.html]));
  const subjectByUserId = new Map(withCard.map((row) => [row.person.userId, row.subject]));

  const result = await notify({
    to: { userIds: withCard.map((row) => row.person.userId) },
    kind: KIND.rewindShareNudge,
    severity: "success",
    title: "Your EasyWay Wrap is still unposted",
    message: "A real, flattering stat from your year — one tap to put your card on your own status.",
    link: "/rewind?share=1",
    email: true,
    push: true,
    dedupeKey: dedupeKeyFor(scope),
    emailHtmlFor: (recipient) => htmlByUserId.get(recipient.id) ?? null,
    emailSubjectFor: (recipient) => subjectByUserId.get(recipient.id),
  });

  return NextResponse.json({ queued: withCard.length, skipped: notYetShared.length - withCard.length, scope, result });
}
