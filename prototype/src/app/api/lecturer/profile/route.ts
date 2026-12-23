import { NextRequest, NextResponse } from "next/server";
import bcryptjs from "bcryptjs";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { LEVELS } from "@/lib/levels";
import { cohortRoomName } from "@/lib/live-classroom";
import {
  describeAssignment,
  isAssigned,
  belongsToLecturer,
  readAssignment,
  studentsInGroup,
  studentWhereForLecturer,
  teachingGroups,
} from "@/lib/lecturer-assignment";
import { batchOfAdmission } from "@/lib/class-batch";
import { releaseStaleNamedStudents } from "@/lib/tutor-rehome";

export const dynamic = "force-dynamic";

const SLOTS = ["morning", "afternoon", "evening", "weekend"] as const;

type LecturerProfile = {
  id: string;
  userId: string;
  status: string;
  branchId: string | null;
  level: string | null;
  sessionSlot: string | null;
  phone: string | null;
  photoUrl: string | null;
  bio: string | null;
  specialization: string | null;
  user: { id: string; name: string | null; email: string };
  branch: { id: string; name: string; mode: string } | null;
};

type LecturerProfileAuth = { error: NextResponse } | { lecturer: LecturerProfile };

async function requireLecturer(): Promise<LecturerProfileAuth> {
  const session = await requireAuthSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const lecturer = await prisma.lecturer.findUnique({
    where: { userId: session.user.id },
    include: {
      user: { select: { id: true, name: true, email: true } },
      branch: { select: { id: true, name: true, mode: true } },
    },
  });

  if (!lecturer) {
    return { error: NextResponse.json({ error: "Lecturer profile not found" }, { status: 404 }) };
  }

  return { lecturer };
}

/**
 * A tutor's own record, the cohort they teach, and that cohort's roster.
 *
 * One request rather than three, because /lecturer/classes and
 * /lecturer/settings both need the whole picture and the tutor portal was
 * already slow enough with a fetch per card.
 */
export async function GET() {
  const auth = await requireLecturer();
  if ("error" in auth) return auth.error;
  const { lecturer } = auth;

  await releaseStaleNamedStudents({ lecturerId: lecturer.id }).catch((error) =>
    console.error("Could not refresh this tutor's student links", error),
  );

  const branches = await prisma.branch.findMany({
    where: { status: "active" },
    orderBy: { name: "asc" },
    select: { id: true, name: true, mode: true },
  });

  // The cohort comes from the ADMIN-SET assignment, read through the same
  // helper the roster and attendance use, so all three agree about who is in
  // this tutor's class.
  const assignment = readAssignment(lecturer);
  const where = studentWhereForLecturer(assignment, lecturer.id);

  const roster = where
    ? (
        await prisma.student.findMany({
          where: { ...(where as Record<string, unknown>), status: "active" } as any,
          select: {
            id: true,
            studentCode: true,
            level: true,
            sessionSlot: true,
            signupSet: true,
            branchId: true,
            admission: true,
            tutorId: true,
            classType: true,
            branch: { select: { name: true } },
            user: { select: { name: true, email: true } },
          },
          orderBy: { createdAt: "asc" },
        })
      ).filter((student) => belongsToLecturer(assignment, lecturer.id, student))
    : [];

  const branchNameMap = new Map(branches.map((branch) => [branch.id, branch.name]));

  /**
   * Every class this tutor runs, split out — the "my classes" page draws one
   * card per entry so an A1-morning tutor who also takes B1 evening sees two
   * classes with two rosters and two "go live" buttons, not one merged blob.
   *
   * A student's intake month lives in the `admission` JSON, so the per-group
   * count is done here in memory rather than in the query.
   *
   * THE CLASSES SPLIT BY BATCH. A tutor with September AND October students in
   * one cohort gets two cards — each with its own roster, its own "go live" and
   * its own room — not one merged class (see `teachingGroups`).
   */
  const teaching = teachingGroups(assignment, branchNameMap, lecturer.id, roster);
  const groups = teaching.map((group) => {
    const members = studentsInGroup(group, roster);
    return {
      key: group.key,
      branchId: group.branchId,
      branchName: group.branchName,
      level: group.level,
      sessionSlot: group.sessionSlot,
      batch: group.batch,
      batchRange: group.batchRange,
      roomName: group.roomName,
      label: group.label,
      studentCount: members.length,
      roster: members.map((student) => ({
        id: student.id,
        name: student.user.name || student.user.email,
        email: student.user.email,
        studentCode: student.studentCode,
        level: student.level,
        branchName: student.branch?.name ?? null,
        sessionSlot: student.sessionSlot,
      })),
    };
  });

  // Students in a cohort the tutor teaches by batch who have NO batch on record.
  // They belong to no batch class, so they would otherwise fall into "assigned
  // individually" and read as a mistake; shown on their own, with the reason.
  // (A student with no batch can still join any of the cohort's live classes.)
  const inABatchCard = new Set(groups.flatMap((group) => group.roster.map((student) => student.id)));
  const unplaced = roster
    .filter((student) => !inABatchCard.has(student.id) && !batchOfAdmission(student.admission))
    .filter((student) =>
      teaching.some(
        (group) => group.batch && studentsInGroup({ ...group, batch: null }, [student]).length > 0,
      ),
    )
    .map((student) => ({
      id: student.id,
      name: student.user.name || student.user.email,
      email: student.user.email,
      studentCode: student.studentCode,
      level: student.level,
      branchName: student.branch?.name ?? null,
      sessionSlot: student.sessionSlot,
    }));

  return NextResponse.json({
    unplaced,
    profile: {
      id: lecturer.id,
      name: lecturer.user.name,
      email: lecturer.user.email,
      phone: lecturer.phone,
      photoUrl: lecturer.photoUrl,
      bio: lecturer.bio,
      specialization: lecturer.specialization,
      branchId: lecturer.branchId,
      branchName: lecturer.branch?.name ?? null,
      isOnlineBranch: lecturer.branch?.mode === "online",
      level: lecturer.level,
      sessionSlot: lecturer.sessionSlot,
    },
    // What the admin assigned. Sent so the tutor portal can SHOW it; there is
    // no longer any route by which the tutor can change it.
    assignment,
    /**
     * One entry per distinct class the tutor runs, each with its own roster,
     * live room and intake range. The page prefers this over `cohort` below;
     * `cohort` is kept for older clients and for the single-class case.
     */
    groups,
    cohort: {
      assigned: isAssigned(assignment),
      label: describeAssignment(assignment, branchNameMap),
      /**
       * The live room is still keyed on the tutor's PRIMARY class — one tutor
       * cannot be in two rooms at once, so a multi-branch assignment still has
       * to pick one, and the primary mirrors the first branch and level the
       * admin selected.
       */
      roomName: cohortRoomName({
        branchName: lecturer.branch?.name,
        level: lecturer.level,
        sessionSlot: lecturer.sessionSlot,
        lecturerId: lecturer.id,
      }),
      studentCount: roster.length,
    },
    roster: roster.map((student) => ({
      id: student.id,
      name: student.user.name || student.user.email,
      email: student.user.email,
      studentCode: student.studentCode,
      level: student.level,
      branchName: student.branch?.name ?? null,
      sessionSlot: student.sessionSlot,
    })),
    branches,
    levels: LEVELS,
    slots: SLOTS,
  });
}

/**
 * Update the tutor's own details, their cohort assignment, or their password.
 *
 * Password changes go through the same route because they are the same form to
 * the person using it, but they require the current password — a hijacked
 * session must not be able to lock the real tutor out.
 */
export async function PUT(request: NextRequest) {
  const auth = await requireLecturer();
  if ("error" in auth) return auth.error;
  const { lecturer } = auth;

  try {
    const body = await request.json().catch(() => ({}));

    const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

    if (newPassword) {
      if (newPassword.length < 8) {
        return NextResponse.json({ error: "Your new password must be at least 8 characters" }, { status: 400 });
      }

      const account = await prisma.user.findUnique({
        where: { id: lecturer.userId },
        select: { password: true },
      });
      const matches = account?.password ? await bcryptjs.compare(currentPassword, account.password) : false;
      if (!matches) {
        return NextResponse.json({ error: "Your current password is not correct" }, { status: 403 });
      }

      await prisma.user.update({
        where: { id: lecturer.userId },
        data: { password: await bcryptjs.hash(newPassword, 10) },
      });
    }

    const name = typeof body.name === "string" ? body.name.trim() : undefined;
    if (name) {
      await prisma.user.update({ where: { id: lecturer.userId }, data: { name } });
    }

    /**
     * A tutor cannot assign themselves.
     *
     * Branch, level, sitting, class type and batch all belong to the admin —
     * they decide who teaches which class, and a tutor who could move
     * themselves could pull another tutor's whole roster, attendance history
     * and gradebook onto their own dashboard by changing one dropdown.
     *
     * Rejected loudly rather than ignored silently, so a client still sending
     * the old fields finds out instead of appearing to save.
     */
    const assignmentKeys = ["branchId", "branchIds", "level", "levels", "sessionSlot", "sessionSlots", "classTypes", "batches"];
    const attempted = assignmentKeys.filter((key) => body[key] !== undefined);
    if (attempted.length > 0) {
      return NextResponse.json(
        {
          error:
            "Your branch, level and class sessions are set by the school office. Contact them to change which class you take.",
          rejectedFields: attempted,
        },
        { status: 403 },
      );
    }

    await prisma.lecturer.update({
      where: { id: lecturer.id },
      data: {
        phone: typeof body.phone === "string" ? body.phone.trim() || null : undefined,
        bio: typeof body.bio === "string" ? body.bio.trim() || null : undefined,
        specialization: typeof body.specialization === "string" ? body.specialization.trim() || null : undefined,
        // A tutor's own photo is theirs to change — it says nothing about
        // which class they teach.
        photoUrl: typeof body.photoUrl === "string" ? body.photoUrl.trim() || null : undefined,
      },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Lecturer profile update failed", error);
    return NextResponse.json({ error: "Could not save your changes" }, { status: 500 });
  }
}
