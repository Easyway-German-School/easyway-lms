import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { renderRewindHolidayEmail } from "@/lib/rewind-holiday-email";
import {
  collectRewindCampaignRecipients,
  parseRewindCampaignScope,
  rewindCardFor,
  type RewindCampaignScope,
} from "@/lib/rewind-campaign-audience";
import { KIND, notify } from "@/lib/notify";

/**
 * THE HOLIDAY WRAP CAMPAIGN — one real send, to everyone at once.
 *
 * Rewind launched two weeks ago and the campaign monitor shows exactly 0
 * reached it. The problem was never the card — it's that nobody was ever
 * told it existed except by stumbling onto /rewind. This is the fix: one
 * email, to every student and tutor, with their own real card already
 * inside it, while the school is quiet for the holidays and an inbox
 * actually has room for it.
 *
 * GET returns a real preview (one genuine recipient's card) plus how many
 * people the POST would reach — a send like this is not undoable, so the
 * office always sees the exact thing and the exact size before firing it.
 * POST is a single idempotent action: a repeat click costs nothing, because
 * `notify`'s dedupeKey is per-person and shared across this whole route.
 *
 * `scope` ("students" | "tutors" | "all") lets the office send each group as
 * its own separate click — tutors get a visibly different card (teal/silver,
 * "with thanks" copy — see rewind-holiday-email.ts), so sending them as one
 * combined action invited exactly the mix-up this parameter exists to avoid.
 * dedupeKey is suffixed by scope for the same reason: sending students today
 * and tutors tomorrow must not look like a repeat click of the same action.
 *
 * Recipient collection and card-building live in rewind-campaign-audience.ts
 * now, shared with the share-nudge campaign (../share-nudge/route.ts) — the
 * two sends reach overlapping people and must agree on who counts as a
 * student/tutor with an email.
 */

export const dynamic = "force-dynamic";

/** People per batch when building cards for the real send — see the POST handler. */
const SEND_CHUNK = 20;

function dedupeKeyFor(scope: RewindCampaignScope): string {
  // Per-scope and per-year on purpose: a second click of "Send" for the
  // SAME scope must re-queue nobody, but sending students today and tutors
  // tomorrow are two different actions, not a repeat of one.
  return `rewind-holiday-${scope}-${new Date().getFullYear()}`;
}

export async function GET(request: Request) {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const scope = parseRewindCampaignScope(new URL(request.url).searchParams.get("scope"));
  const [people, alreadySentCount] = await Promise.all([
    collectRewindCampaignRecipients(gate.session.user.tenantId ?? null, scope),
    // Lets the panel say "already sent" on a reload instead of looking like a
    // fresh, unsent campaign — the send itself is idempotent (dedupeKey), but
    // the admin UI had no memory of that fact across a page load, which is
    // exactly what made a slow 1000+-person send look like it might not have
    // gone through.
    prisma.notification.count({ where: { kind: KIND.rewindHoliday, dedupeKey: dedupeKeyFor(scope) } }),
  ]);
  const sample = people.find((p) => !p.optedOut) ?? people[0] ?? null;

  let previewHtml: string | null = null;
  let previewName: string | null = null;
  if (sample) {
    const data = await rewindCardFor(sample);
    previewHtml = renderRewindHolidayEmail({
      recipientName: sample.name,
      data,
      photoUrl: data?.photoUrl ?? null,
      avatarColor: data?.avatarColor ?? null,
      role: sample.role,
    });
    previewName = sample.name;
  }

  return NextResponse.json({
    audienceCount: people.length,
    studentCount: people.filter((p) => p.role === "student").length,
    tutorCount: people.filter((p) => p.role === "tutor").length,
    previewHtml,
    previewName,
    alreadySent: alreadySentCount > 0,
    alreadySentCount,
  });
}

export async function POST(request: Request) {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const scope = parseRewindCampaignScope(new URL(request.url).searchParams.get("scope"));
  const people = await collectRewindCampaignRecipients(gate.session.user.tenantId ?? null, scope);
  if (people.length === 0) return NextResponse.json({ queued: 0, skipped: 0 });

  // Chunked and parallel, not one-by-one — building a real card does a real
  // DB round trip (getRewindData), and a fully sequential loop over a
  // thousand-plus people is what turned the office's last send into a long
  // enough wait that reloading the page while it ran looked like a failure.
  const cardByUserId = new Map<string, string>();
  for (let offset = 0; offset < people.length; offset += SEND_CHUNK) {
    const batch = people.slice(offset, offset + SEND_CHUNK);
    await Promise.all(
      batch.map(async (person) => {
        const data = await rewindCardFor(person);
        cardByUserId.set(
          person.userId,
          renderRewindHolidayEmail({
            recipientName: person.name,
            data,
            photoUrl: data?.photoUrl ?? null,
            avatarColor: data?.avatarColor ?? null,
            role: person.role,
          }),
        );
      }),
    );
  }

  const result = await notify({
    to: { userIds: people.map((p) => p.userId) },
    kind: KIND.rewindHoliday,
    severity: "success",
    title: "Your EasyWay Wrap is ready",
    message: "EasyWay is closed for the holidays — here's your year, wrapped up. Open it before term starts again.",
    link: "/rewind",
    email: true,
    push: true,
    dedupeKey: dedupeKeyFor(scope),
    emailHtmlFor: (recipient) => cardByUserId.get(recipient.id) ?? null,
  });

  return NextResponse.json({ queued: people.length, scope, result });
}
