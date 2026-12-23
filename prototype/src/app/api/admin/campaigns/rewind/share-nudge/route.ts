import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { renderRewindShareNudgeEmail } from "@/lib/rewind-share-nudge-email";
import {
  collectRewindCampaignRecipients,
  parseRewindCampaignScope,
  rewindDataForCampaign,
  userIdsWhoHaveShared,
  type RewindCampaignRecipient,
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
 * RewindEvent is excluded outright.
 *
 * Unlike the holiday route, a zero-class person is NOT excluded — the first
 * version of this campaign skipped them (nothing to brag about), which
 * quietly dropped most of the audience. rewind-share-nudge-email.ts's own
 * fallback headline handles that honestly instead, so the only people this
 * route actually skips are opted-out accounts.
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

async function withCards<T extends RewindCampaignRecipient>(people: T[]) {
  const out: Array<{ person: T; subject: string; html: string }> = [];
  for (let offset = 0; offset < people.length; offset += SEND_CHUNK) {
    const batch = people.slice(offset, offset + SEND_CHUNK);
    const built = await Promise.all(
      batch.map(async (person) => {
        const data = await rewindDataForCampaign(person);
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

  // Prefer a real stat for the preview — it's the more representative case,
  // and the office should see the flattering version by default. Falls back
  // to whoever's first (fresh-start copy and all) if nobody in the first
  // batch scanned has a real one — capped so a preview load never has to
  // run getRewindData across the whole (1000+-person) audience.
  const PREVIEW_SCAN_LIMIT = 40;
  let previewHtml: string | null = null;
  let previewName: string | null = null;
  let fallbackHtml: string | null = null;
  let fallbackName: string | null = null;
  for (const candidate of notYetShared.slice(0, PREVIEW_SCAN_LIMIT)) {
    const data = await rewindDataForCampaign(candidate);
    if (!data) continue;
    const rendered = renderRewindShareNudgeEmail({ recipientName: candidate.name, data }).html;
    if (data.classesCount > 0) {
      previewHtml = rendered;
      previewName = candidate.name;
      break;
    }
    if (!fallbackHtml) {
      fallbackHtml = rendered;
      fallbackName = candidate.name;
    }
  }
  if (!previewHtml) {
    previewHtml = fallbackHtml;
    previewName = fallbackName;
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

  // Everyone not opted out gets built now, zero classes included — the
  // email itself picks the fresh-start copy for anyone with nothing to brag
  // about yet (see pickHeadlineStat in rewind-share-nudge-email.ts). Only an
  // opted-out person, or a genuinely missing record, comes back empty here.
  const withCard = await withCards(notYetShared);
  if (withCard.length === 0) return NextResponse.json({ queued: 0, skipped: notYetShared.length });

  const htmlByUserId = new Map(withCard.map((row) => [row.person.userId, row.html]));
  const subjectByUserId = new Map(withCard.map((row) => [row.person.userId, row.subject]));

  const result = await notify({
    to: { userIds: withCard.map((row) => row.person.userId) },
    kind: KIND.rewindShareNudge,
    severity: "success",
    // The bell and push share one line across the whole batch (no per-
    // recipient hook for those channels, unlike email's subject/body) — kept
    // deliberately generic so it reads true whether this person has a card
    // ready to post or is only just getting started.
    title: "Your EasyWay Wrap is waiting",
    message: "See where you stand this year — open your Wrap now.",
    link: "/rewind",
    email: true,
    push: true,
    dedupeKey: dedupeKeyFor(scope),
    emailHtmlFor: (recipient) => htmlByUserId.get(recipient.id) ?? null,
    emailSubjectFor: (recipient) => subjectByUserId.get(recipient.id),
  });

  return NextResponse.json({ queued: withCard.length, skipped: notYetShared.length - withCard.length, scope, result });
}
