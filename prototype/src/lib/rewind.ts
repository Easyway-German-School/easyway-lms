import { prisma } from "@/lib/prisma";
import { profileFor } from "@/lib/learner-intelligence";
import { isUsableProfilePhoto } from "@/lib/photo-quality";
import { avatarOrDefault, BACKGROUNDS } from "@/lib/avatar";

/**
 * EASYWAY REWIND — the year-end, share-to-WhatsApp-status recap.
 *
 * The numbers below are all real, pulled from the same tables and the same
 * behaviour engine (see learner-intelligence.ts) that staff use to spot a
 * student quietly disengaging. The ONLY liberty this file takes is tone:
 * every archetype a viewer can see here is a flattering one, and every line
 * of copy is written to flatter rather than to inform. That split is
 * deliberate — see publicArchetype() below — because the staff-facing labels
 * ("fading", "ghost", "skimmer") exist to trigger a phone call, not a brag
 * post, and must never reach a share card.
 *
 * A standard class is assumed to run 1.5 hours; nothing in the schema
 * records an actual duration, so "hours studied" is classes-attended times
 * that constant, not a stopwatch total.
 */

const STANDARD_SESSION_HOURS = 1.5;

type IconKey = "flame" | "clock" | "sparkles" | "refresh" | "book" | "community" | "shield";

export type RewindArchetype = {
  key: string;
  label: string;
  line: string;
  icon: IconKey;
};

const PUBLIC_ARCHETYPES: Record<string, Omit<RewindArchetype, "key">> = {
  night_owl: {
    label: "Night Owl",
    line: "Most of your best moments happened after 9pm. You run on your own clock, and it works.",
    icon: "clock",
  },
  early_bird: {
    label: "Early Riser",
    line: "Before most of the city is awake, you're already at it. That kind of discipline compounds.",
    icon: "sparkles",
  },
  grinder: {
    label: "Grinder",
    line: "Heavy, consistent hours, week after week. This is what being near the top of the class actually looks like.",
    icon: "flame",
  },
  clockwork: {
    label: "Clockwork",
    line: "Same hours, same days, every single week. The most dependable kind of learner there is.",
    icon: "refresh",
  },
  binger: {
    label: "Deep Diver",
    line: "When you sit down, you really sit down. Long, focused sessions — depth over frequency.",
    icon: "book",
  },
  social: {
    label: "Community Star",
    line: "You show up for the people as much as the lessons. That energy is contagious.",
    icon: "community",
  },
  steady: {
    label: "Steady Riser",
    line: "Regular, dependable, quietly excellent. This is exactly what consistency looks like from the outside.",
    icon: "shield",
  },
};

/** Any archetype not on the flattering list above — including every real
 *  risk signal — lands here instead of leaking staff-facing copy. */
const SAFE_FALLBACK: Omit<RewindArchetype, "key"> = {
  label: "Rising Star",
  line: "You showed up this year, and that's the whole game. Everything else is built on that.",
  icon: "sparkles",
};

function publicArchetype(key: string): RewindArchetype {
  const copy = PUBLIC_ARCHETYPES[key];
  return copy ? { key, ...copy } : { key: "fallback", ...SAFE_FALLBACK };
}

function initialOf(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  return trimmed ? trimmed[0]!.toUpperCase() : "?";
}

function firstName(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  return trimmed ? trimmed.split(/\s+/)[0]! : "You";
}

/** Rank `mine` against `scores` (descending = better) as a "top X%" figure. */
function topPercentOf(mine: number, scores: number[]): number | null {
  if (scores.length < 3) return null; // too small a cohort to mean anything
  const ahead = scores.filter((s) => s > mine).length;
  const percent = Math.round(((ahead + 1) / scores.length) * 100);
  return Math.max(1, percent);
}

export type RewindData = {
  role: "student" | "tutor";
  name: string;
  initial: string;
  year: number;
  /** e.g. "Level B1" (student) or "Teaching since 2023" (tutor). */
  levelLabel: string;
  levelHeadline: string;
  levelSub: string;
  classesLabel: string;
  classesCount: number;
  hours: number;
  streakDays: number;
  archetype: RewindArchetype;
  percentTop: number | null;
  percentScope: string;
  communityHeadline: string;
  communitySub: string;
  cardTagline: string;
  /**
   * Only ever set once isUsableProfilePhoto() (src/lib/photo-quality.ts) has
   * actually vetted it — null means "show the initial", never "photo pending".
   * A caller never needs its own face/quality check; this field already is one.
   */
  photoUrl: string | null;
  /** The student's own avatar colour (src/lib/avatar.ts). Null for tutors. */
  avatarColor: string | null;
};

export async function getStudentRewind(userId: string): Promise<RewindData | null> {
  const student = await prisma.student.findUnique({
    where: { userId },
    select: {
      id: true,
      level: true,
      classesStartedAt: true,
      createdAt: true,
      admission: true,
      avatar: true,
      user: { select: { name: true, tenantId: true } },
    },
  });
  if (!student) return null;

  const admission =
    student.admission && typeof student.admission === "object" && !Array.isArray(student.admission)
      ? (student.admission as Record<string, unknown>)
      : null;
  const rawPhotoUrl = typeof admission?.photoUrl === "string" ? admission.photoUrl : null;
  const avatarColor = BACKGROUNDS[avatarOrDefault(student.avatar, student.user.name ?? userId).bg];

  const now = new Date();
  const yearStart = new Date(now.getFullYear(), 0, 1);

  const [profile, attendanceRows, photoUrl] = await Promise.all([
    profileFor(userId, student.user.name ?? undefined),
    prisma.attendance.findMany({
      where: { studentId: student.id, present: true, date: { gte: yearStart } },
      select: { id: true },
    }),
    isUsableProfilePhoto(rawPhotoUrl).then((usable) => (usable ? rawPhotoUrl : null)),
  ]);

  const classesCount = attendanceRows.length;
  const hours = Math.round(classesCount * STANDARD_SESSION_HOURS);
  const streakDays = profile.signals.currentStreak ?? 0;

  const since = student.classesStartedAt ?? student.createdAt;
  const monthsIn = Math.max(1, Math.round((now.getTime() - since.getTime()) / (30 * 86400000)));

  const peers = await prisma.student.findMany({
    where: { level: student.level, user: { tenantId: student.user.tenantId } },
    select: { userId: true },
  });
  const peerProfiles = peers.length > 2
    ? await prisma.learnerBehaviourProfile.findMany({
        where: { userId: { in: peers.map((p) => p.userId) } },
        select: { engagementScore: true },
      })
    : [];
  const percentTop = topPercentOf(profile.engagementScore, peerProfiles.map((p) => p.engagementScore));

  const name = student.user.name ?? "Student";
  const archetype = publicArchetype(profile.archetype);

  return {
    role: "student",
    name,
    initial: initialOf(name),
    year: now.getFullYear(),
    levelLabel: `Level ${student.level}`,
    levelHeadline: `${monthsIn} ${monthsIn === 1 ? "month" : "months"} into German, already at Level ${student.level}.`,
    levelSub: "Every class on the calendar got you here. Momentum like this doesn't happen by accident.",
    classesLabel: "classes attended",
    classesCount,
    hours,
    streakDays,
    archetype,
    percentTop,
    percentScope: `Level ${student.level}`,
    communityHeadline: percentTop
      ? `Top ${percentTop}% of Level ${student.level}`
      : "Building a real habit",
    communitySub: percentTop
      ? `Ahead of most of your cohort on time actually spent practising, not just attending.`
      : "Still early days for a cohort comparison — the habit itself is the win so far.",
    cardTagline: `${firstName(name)} is becoming globally relevant.`,
    photoUrl,
    avatarColor,
  };
}

export async function getTutorRewind(userId: string): Promise<RewindData | null> {
  const lecturer = await prisma.lecturer.findUnique({
    where: { userId },
    select: {
      id: true,
      startedAt: true,
      photoUrl: true,
      user: { select: { name: true, tenantId: true, createdAt: true } },
    },
  });
  if (!lecturer) return null;

  const now = new Date();
  const yearStart = new Date(now.getFullYear(), 0, 1);

  const [profile, rows, photoUrl] = await Promise.all([
    profileFor(userId, lecturer.user.name ?? undefined),
    prisma.attendance.findMany({
      where: { student: { tutorId: lecturer.id }, date: { gte: yearStart } },
      select: { date: true, deliveryHalf: true, studentId: true },
    }),
    isUsableProfilePhoto(lecturer.photoUrl).then((usable) => (usable ? lecturer.photoUrl : null)),
  ]);

  const sessionKeys = new Set(rows.map((r) => `${r.date.toISOString().slice(0, 10)}_${r.deliveryHalf}`));
  const classesCount = sessionKeys.size;
  const studentsTaught = new Set(rows.map((r) => r.studentId)).size;
  const hours = Math.round(classesCount * STANDARD_SESSION_HOURS);
  const streakDays = profile.signals.currentStreak ?? 0;

  const since = lecturer.startedAt ?? lecturer.user.createdAt;
  const yearsIn = Math.max(0, (now.getTime() - since.getTime()) / (365 * 86400000));
  const tenureLabel = yearsIn >= 1 ? `${Math.round(yearsIn)} years teaching` : "Teaching this year";

  const tutorPeers = await prisma.lecturer.findMany({
    where: { user: { tenantId: lecturer.user.tenantId } },
    select: { userId: true },
  });
  const peerProfiles = tutorPeers.length > 2
    ? await prisma.learnerBehaviourProfile.findMany({
        where: { userId: { in: tutorPeers.map((p) => p.userId) } },
        select: { engagementScore: true },
      })
    : [];
  const percentTop = topPercentOf(profile.engagementScore, peerProfiles.map((p) => p.engagementScore));

  const name = lecturer.user.name ?? "Tutor";
  const archetype = publicArchetype(profile.archetype);

  return {
    role: "tutor",
    name,
    initial: initialOf(name),
    year: now.getFullYear(),
    levelLabel: tenureLabel,
    levelHeadline: `${studentsTaught} ${studentsTaught === 1 ? "student" : "students"} taught this year.`,
    levelSub: "Every one of them further along in German because you showed up for it.",
    classesLabel: "class sessions delivered",
    classesCount,
    hours,
    streakDays,
    archetype,
    percentTop,
    percentScope: "tutors this year",
    communityHeadline: percentTop ? `Top ${percentTop}% of tutors this year` : "Building real momentum",
    communitySub: percentTop
      ? "Measured on time actually invested in teaching, not just a roster count."
      : "Still early days for a staff-wide comparison — the hours already speak for themselves.",
    cardTagline: `${firstName(name)} is shaping the next generation of German speakers.`,
    photoUrl,
    avatarColor: null,
  };
}

export async function getRewindData(userId: string, role: "student" | "tutor"): Promise<RewindData | null> {
  return role === "tutor" ? getTutorRewind(userId) : getStudentRewind(userId);
}
