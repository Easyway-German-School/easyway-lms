import { prisma } from "@/lib/prisma";
import { getRewindData, type RewindData } from "@/lib/rewind";

/**
 * Shared between every Wrap campaign send (the holiday email, the share
 * nudge, and whatever comes after) so "who counts as a student/tutor with an
 * email" is answered in exactly one place.
 */

export type RewindCampaignScope = "students" | "tutors" | "all";

export function parseRewindCampaignScope(value: string | null): RewindCampaignScope {
  return value === "students" || value === "tutors" ? value : "all";
}

export type RewindCampaignRecipient = {
  userId: string;
  name: string | null;
  email: string | null;
  role: "student" | "tutor";
  /** Opted out of behaviour tracking — gets the no-card fallback, never their real numbers. */
  optedOut: boolean;
};

export async function collectRewindCampaignRecipients(
  tenantId: string | null,
  scope: RewindCampaignScope,
): Promise<RewindCampaignRecipient[]> {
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

  const people: RewindCampaignRecipient[] = [];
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
export async function rewindCardFor(person: RewindCampaignRecipient): Promise<RewindData | null> {
  if (person.optedOut) return null;
  const data = await getRewindData(person.userId, person.role);
  return data && data.classesCount > 0 ? data : null;
}

/**
 * The raw card, zero classes and all — for a caller with its own honest
 * fallback for "nothing to brag about yet" rather than the holiday email's
 * blanket exclusion. Still respects opt-out: that is a privacy decision, not
 * a stats-quality one, and applies regardless of which caller is asking.
 */
export async function rewindDataForCampaign(person: RewindCampaignRecipient): Promise<RewindData | null> {
  if (person.optedOut) return null;
  return getRewindData(person.userId, person.role);
}

/** Every userId who has ever pressed Share or Copy/Download on their own card, tenant-scoped. */
export async function userIdsWhoHaveShared(tenantId: string | null): Promise<Set<string>> {
  const rows = await prisma.rewindEvent.findMany({
    where: { kind: "shared", ...(tenantId ? { tenantId } : {}) },
    select: { userId: true },
    distinct: ["userId"],
  });
  return new Set(rows.map((r) => r.userId));
}
