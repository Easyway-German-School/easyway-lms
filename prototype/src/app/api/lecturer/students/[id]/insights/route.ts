import { NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { belongsToLecturer, readAssignment } from "@/lib/lecturer-assignment";
import { profileFor } from "@/lib/learner-intelligence";
import { ARCHETYPES, bestHours, hourLabel } from "@/lib/learner-signals";
import { getStudentMastery, MASTERY_SKILLS } from "@/lib/skill-mastery";

export const dynamic = "force-dynamic";

/**
 * How this one student actually learns — for the tutor who teaches them.
 *
 * Everything here already exists: the rhythm/risk engine behind the admin's
 * Mission Control, and the skill-mastery numbers AI grading already writes.
 * Neither ever reached a tutor before. This is read-only and best-effort —
 * a missing behaviour profile or mastery row degrades to nulls/empties, never
 * a 500, because a tutor glancing at one student should never be blocked by
 * the intelligence layer having nothing to say yet.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: studentId } = await params;
  const session = await requireAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const lecturer = await prisma.lecturer.findUnique({ where: { userId: session.user.id } });
  if (!lecturer) return NextResponse.json({ error: "Lecturer profile not found" }, { status: 404 });

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      userId: true,
      tutorId: true,
      branchId: true,
      level: true,
      sessionSlot: true,
      signupSet: true,
      classType: true,
      coTutors: { select: { lecturerId: true } },
      user: { select: { name: true } },
    },
  });
  if (!student) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const assignment = readAssignment(lecturer);
  if (!belongsToLecturer(assignment, lecturer.id, student)) {
    return NextResponse.json({ error: "Not your student" }, { status: 403 });
  }

  try {
    const [profile, mastery] = await Promise.all([
      profileFor(student.userId, student.user?.name ?? undefined),
      getStudentMastery(student.id),
    ]);

    const archetype = ARCHETYPES[profile.archetype];
    const goodHours = bestHours(profile).map((hour) => hourLabel(hour));
    const weakestSkill = mastery[0] ?? null;

    return NextResponse.json({
      archetype: { key: profile.archetype, label: archetype.label, blurb: archetype.blurb, tone: archetype.tone },
      summary: profile.summary,
      engagementScore: profile.engagementScore,
      riskScore: profile.riskScore,
      daysSinceSeen: profile.daysSinceSeen,
      goodHoursToReach: goodHours,
      skills: MASTERY_SKILLS.map((skill) => {
        const row = mastery.find((m) => m.skill === skill);
        return { skill, mastery: row?.mastery ?? null, attempts: row?.attempts ?? 0 };
      }),
      weakestSkill: weakestSkill && weakestSkill.attempts > 0 ? weakestSkill.skill : null,
    });
  } catch (error) {
    console.warn("[lecturer/students/insights] could not build insight panel", error);
    return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  }
}
