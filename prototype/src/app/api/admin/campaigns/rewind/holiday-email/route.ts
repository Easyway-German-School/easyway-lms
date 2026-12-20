import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { getRewindData } from "@/lib/rewind";
import { renderRewindHolidayEmail } from "@/lib/rewind-holiday-email";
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
 */

export const dynamic = "force-dynamic";

/** People per batch when building cards for the real send — see the POST handler. */
const SEND_CHUNK = 20;

type Scope = "students" | "tutors" | "all";

function parseScope(value: string | null): Scope {
  return value === "students" || value === "tutors" ? value : "all";
}

function dedupeKeyFor(scope: Scope): string {
  // Per-scope and per-year on purpose: a second click of "Send" for the
  // SAME scope must re-queue nobody, but sending students today and tutors
  // tomorrow are two different actions, not a repeat of one.
  return `rewind-holiday-${scope}-${new Date().getFullYear()}`;
}

type Recipient = {
  userId: string;
  name: string | null;
  email: string | null;
  role: "student" | "tutor";
  /** Opted out of behaviour tracking — gets the no-card fallback, never their real numbers. */
  optedOut: boolean;
};

async function collectRecipients(tenantId: string | null, scope: Scope): Promise<Recipient[]> {
  const tenantFilter = tenantId ? { tenantId } : {};
  const [students, lecturers] = await Promise.all([
    scope === "tutors"
      ? []
      : prisma.student.findMany({
          where: { user: tenantFilter },
          select: { user: { select: { id: true, name: true, email: true, analyticsOptOutAt: true } } },
        }),
    scope === "students"
      ? []
      : prisma.lecturer.findMany({
          where: { user: tenantFilter },
          select: { user: { select: { id: true, name: true, email: true, analyticsOptOutAt: true } } },
        }),
  ]);

  const people: Recipient[] = [];
  for (const s of students) {
    if (!s.user.email) continue;
    people.push({
      userId: s.user.id,
      name: s.user.name,
      email: s.user.email,
      role: "student",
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
      optedOut: Boolean(l.user.analyticsOptOutAt),
    });
  }
  return people;
}

/**
 * A card worth sending — nobody gets told "0 classes this year" over the
 * holidays. `data.photoUrl` and `data.avatarColor` are already vetted by
 * getRewindData (src/lib/rewind.ts calls isUsableProfilePhoto on the way in),
 * so nothing here re-checks a photo or re-derives a colour — there is exactly
 * one place that decides whether a photo is good enough to show.
 */
async function cardFor(person: Recipient) {
  if (person.optedOut) return null;
  const data = await getRewindData(person.userId, person.role);
  return data && data.classesCount > 0 ? data : null;
}

export async function GET(request: Request) {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const scope = parseScope(new URL(request.url).searchParams.get("scope"));
  const [people, alreadySentCount] = await Promise.all([
    collectRecipients(gate.session.user.tenantId ?? null, scope),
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
    const data = await cardFor(sample);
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

  const scope = parseScope(new URL(request.url).searchParams.get("scope"));
  const people = await collectRecipients(gate.session.user.tenantId ?? null, scope);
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
        const data = await cardFor(person);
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
