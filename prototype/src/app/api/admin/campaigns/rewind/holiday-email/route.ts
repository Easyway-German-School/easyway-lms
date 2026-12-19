import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { getRewindData } from "@/lib/rewind";
import { renderRewindHolidayEmail } from "@/lib/rewind-holiday-email";
import { KIND, notify } from "@/lib/notify";

/**
 * THE HOLIDAY REWIND CAMPAIGN — one real send, to everyone at once.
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
 */

export const dynamic = "force-dynamic";

type Recipient = {
  userId: string;
  name: string | null;
  email: string | null;
  role: "student" | "tutor";
  photoUrl: string | null;
  /** Opted out of behaviour tracking — gets the no-card fallback, never their real numbers. */
  optedOut: boolean;
};

async function collectRecipients(tenantId: string | null): Promise<Recipient[]> {
  const tenantFilter = tenantId ? { tenantId } : {};
  const [students, lecturers] = await Promise.all([
    prisma.student.findMany({
      where: { user: tenantFilter },
      select: {
        admission: true,
        user: { select: { id: true, name: true, email: true, analyticsOptOutAt: true } },
      },
    }),
    prisma.lecturer.findMany({
      where: { user: tenantFilter },
      select: { user: { select: { id: true, name: true, email: true, analyticsOptOutAt: true } } },
    }),
  ]);

  const people: Recipient[] = [];
  for (const s of students) {
    if (!s.user.email) continue;
    const admission =
      s.admission && typeof s.admission === "object" && !Array.isArray(s.admission)
        ? (s.admission as Record<string, unknown>)
        : null;
    const photoUrl = typeof admission?.photoUrl === "string" ? admission.photoUrl : null;
    people.push({
      userId: s.user.id,
      name: s.user.name,
      email: s.user.email,
      role: "student",
      photoUrl,
      optedOut: Boolean(s.user.analyticsOptOutAt),
    });
  }
  for (const l of lecturers) {
    if (!l.user.email) continue;
    people.push({
      userId: l.user.id,
      name: l.user.name,
      email: l.user.email,
      role: "tutor",
      photoUrl: null,
      optedOut: Boolean(l.user.analyticsOptOutAt),
    });
  }
  return people;
}

/** A card worth sending — nobody gets told "0 classes this year" over the holidays. */
async function cardFor(person: Recipient) {
  if (person.optedOut) return null;
  const data = await getRewindData(person.userId, person.role);
  return data && data.classesCount > 0 ? data : null;
}

export async function GET() {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const people = await collectRecipients(gate.session.user.tenantId ?? null);
  const sample = people.find((p) => !p.optedOut) ?? people[0] ?? null;

  let previewHtml: string | null = null;
  let previewName: string | null = null;
  if (sample) {
    const data = await cardFor(sample);
    previewHtml = renderRewindHolidayEmail({ recipientName: sample.name, data, photoUrl: sample.photoUrl });
    previewName = sample.name;
  }

  return NextResponse.json({ audienceCount: people.length, previewHtml, previewName });
}

export async function POST() {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const people = await collectRecipients(gate.session.user.tenantId ?? null);
  if (people.length === 0) return NextResponse.json({ queued: 0, skipped: 0 });

  const cardByUserId = new Map<string, string>();
  for (const person of people) {
    const data = await cardFor(person);
    cardByUserId.set(
      person.userId,
      renderRewindHolidayEmail({ recipientName: person.name, data, photoUrl: person.photoUrl }),
    );
  }

  const result = await notify({
    to: { userIds: people.map((p) => p.userId) },
    kind: KIND.rewindHoliday,
    severity: "success",
    title: "Your EasyWay Rewind is ready",
    message: "EasyWay is closed for the holidays — here's your year, wrapped up. Open it before term starts again.",
    link: "/rewind",
    email: true,
    push: true,
    // Shared across every recipient on purpose: a second click of "Send" in
    // the admin UI must re-queue nobody, whatever reason it was clicked again.
    dedupeKey: `rewind-holiday-${new Date().getFullYear()}`,
    emailHtmlFor: (recipient) => cardByUserId.get(recipient.id) ?? null,
  });

  return NextResponse.json({ queued: people.length, result });
}
