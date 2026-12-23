import { NextRequest, NextResponse } from "next/server";
import bcryptjs from "bcryptjs";
import { prisma, unguardedPrisma } from "@/lib/prisma";
import { writeAudit, toJsonValue } from "@/lib/prisma-guard";

import { requireCapability, scopedBranchIds } from "@/lib/admin-roles";
import {
  COURSE_LEVELS,
  assignmentToData,
  describeAssignment,
  hasBatchConstraint,
  isAssigned,
  readAssignment,
  studentWhereForLecturer,
  belongsToLecturer,
  type CourseLevel,
} from "@/lib/lecturer-assignment";
import { KIND, notify } from "@/lib/notify";
import {
  rehomeStudentsAfterTutorDeactivation,
  releaseStaleNamedStudents,
} from "@/lib/tutor-rehome";
import {
  isEmploymentType,
  isLecturerStatus,
  LECTURER_STATUS_META,
  readLecturerStatus,
} from "@/lib/lecturer-status";
import { lecturerFeatures, parseLecturerFeatures } from "@/lib/lecturer-features";
import { generateTempPassword } from "@/lib/student-password";
import { sendTutorWelcomeEmail } from "@/lib/tutor-welcome-email";

export const maxDuration = 60;

/**
 * Tutor administration.
 *
 * A tutor's branches, levels, sittings, class types and batches are set here
 * and nowhere else. The tutor portal reads them; it does not write them. That
 * is the whole point — the school needs one answer to "who teaches this class"
 * that a tutor cannot change out from under it.
 */

async function ensureLecturerTemplateCourse(level: CourseLevel) {
  const pathway = await prisma.pathway.upsert({
    where: { name: "Lecturer Uploaded Courses" },
    update: {},
    create: {
      name: "Lecturer Uploaded Courses",
      headline: "Courses uploaded by lecturers",
      description: "Core course templates for lecturer-led classes.",
      duration: "8 weeks",
      level: "A1-C2",
    },
  });

  return prisma.course.upsert({
    where: {
      source_externalId: {
        source: "lecturer-template",
        externalId: level,
      },
    },
    update: {
      title: `German ${level} Class Materials`,
      description: `Core ${level} materials and updates for students at this level.`,
      level,
      duration: 60,
      pathwayId: pathway.id,
    },
    create: {
      pathwayId: pathway.id,
      title: `German ${level} Class Materials`,
      description: `Core ${level} materials and updates for students at this level.`,
      order: 900,
      duration: 60,
      level,
      source: "lecturer-template",
      externalId: level,
    },
  });
}

/**
 * Give the tutor a Class row per level they teach, so materials they upload
 * have somewhere to hang. Idempotent: re-saving an assignment that already has
 * its classes adds nothing, and levels removed from the assignment keep their
 * classes rather than deleting a tutor's uploaded materials as a side effect.
 */
async function syncLecturerClasses(lecturerId: string, levels: string[]) {
  const existing = await prisma.class.findMany({
    where: { lecturerId },
    include: { course: { select: { level: true } } },
  });
  const covered = new Set(existing.map((klass) => klass.course.level));

  for (const level of levels) {
    if (covered.has(level)) continue;
    const course = await ensureLecturerTemplateCourse(level as CourseLevel);
    await prisma.class.create({
      data: {
        courseId: course.id,
        lecturerId,
        name: `${level} class`,
        description: `Class for ${level} students taught by this lecturer.`,
      },
    });
  }
}

/**
 * How many students this tutor actually has — the class description AND
 * anybody the office named onto them.
 *
 * It counted only the description before, so a tutor created for one named
 * student read "0 students" on their own card while that student sat on their
 * register. Two different answers to the same question on two screens is how
 * an office stops trusting either.
 *
 * MUST filter `status: "active"`, same as every other roster reader
 * (resolveRoster, /api/admin/lecturers/students, /api/lecturer/profile) —
 * this was the one that forgot it, so a tutor with paused/graduated/withdrawn
 * students on the books read "5 students" on their card while the roster
 * panel underneath, filtered correctly, showed 1.
 */
async function countStudents(assignment: ReturnType<typeof readAssignment>, lecturerId: string) {
  const where = studentWhereForLecturer(assignment, lecturerId);
  if (!where) return 0;
  const activeWhere = { ...(where as Record<string, unknown>), status: "active" };
  if (!hasBatchConstraint(assignment)) {
    return prisma.student.count({ where: activeWhere as any });
  }
  const rows = await prisma.student.findMany({
    where: activeWhere as any,
    select: {
      admission: true,
      tutorId: true,
      coTutors: { select: { lecturerId: true } },
      branchId: true,
      level: true,
      sessionSlot: true,
      signupSet: true,
      classType: true,
    },
  });
  return rows.filter((row) => belongsToLecturer(assignment, lecturerId, row)).length;
}

export async function GET() {
  const gate = await requireCapability("staff");
  if (!gate.ok) return gate.response;

  // A cleared class used to leave Student.tutorId pointing at the old tutor,
  // so the card still said "12 students" after everyone had moved. Refresh
  // those links before counting, which is the same read the tutor portal uses.
  await releaseStaleNamedStudents({
    tenantId: gate.session.user.tenantId ?? null,
  }).catch((error) => console.error("Could not refresh tutor student links", error));

  const [lecturers, branches] = await Promise.all([
    prisma.lecturer.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        classes: { include: { course: true }, orderBy: { createdAt: "asc" } },
      },
    }),
    prisma.branch.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, mode: true } }),
  ]);

  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));

  /**
   * BRANCH SCOPING — an admin restricted to specific branches sees only the
   * tutors assigned to at least one of them. A tutor with no branch in their
   * assignment at all (`branchIds` empty — "No class assigned") is not shown
   * to a restricted admin either: there is nothing about them that says they
   * belong inside the restriction, and the safer reading of "unassigned" is
   * "not yet this admin's to see", not "visible everywhere".
   */
  const allowedBranchIds = scopedBranchIds(gate.admin);

  const rows = (
    await Promise.all(
      lecturers.map(async (lecturer) => {
        const assignment = readAssignment(lecturer);
        if (allowedBranchIds && !assignment.branchIds.some((id) => allowedBranchIds.includes(id))) {
          return null;
        }
        return {
          id: lecturer.id,
          user: lecturer.user,
          specialization: lecturer.specialization,
          bio: lecturer.bio,
          phone: lecturer.phone,
          photoUrl: lecturer.photoUrl,
          status: readLecturerStatus(lecturer.status),
          statusNote: lecturer.statusNote,
          statusChangedAt: lecturer.statusChangedAt,
          // Resolved rather than raw, so the admin form shows the same answer
          // the tutor's own portal acts on — including the
          // null-means-everything default, which a raw column would render as
          // no boxes ticked.
          features: lecturerFeatures(lecturer.features),
          employmentType: lecturer.employmentType,
          startedAt: lecturer.startedAt,
          assignment,
          assignmentLabel: describeAssignment(assignment, branchNames),
          studentCount: await countStudents(assignment, lecturer.id),
          classes: lecturer.classes.map((klass) => ({
            id: klass.id,
            name: klass.name,
            course: { title: klass.course.title, level: klass.course.level },
          })),
        };
      }),
    )
  ).filter((row): row is NonNullable<typeof row> => row !== null);

  return NextResponse.json({ lecturers: rows, branches });
}

export async function POST(request: NextRequest) {
  const gate = await requireCapability("staff");
  if (!gate.ok) return gate.response;

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const requestedPassword = typeof body?.password === "string" ? body.password : "";
  const password = requestedPassword.trim() ? requestedPassword : generateTempPassword();
  const specialization = typeof body?.specialization === "string" ? body.specialization.trim() : "";
  const bio = typeof body?.bio === "string" ? body.bio.trim() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const photoUrl = typeof body?.photoUrl === "string" ? body.photoUrl.trim() : "";

  if (!name || !email) {
    return NextResponse.json({ error: "Name and email are required" }, { status: 400 });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 });
  }

  if (requestedPassword.trim() && password.length < 8) {
    return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 });
  }

  const assignment = assignmentToData(body ?? {});

  // A newly created tutor is active unless the office says otherwise — the
  // usual case is hiring somebody, and "probation" is the only other sensible
  // starting point.
  const status = isLecturerStatus(body?.status) ? body.status : "active";
  const employmentType = isEmploymentType(body?.employmentType) ? body.employmentType : null;
  const startedAtRaw = body?.startedAt ? new Date(body.startedAt) : null;
  const startedAt = startedAtRaw && !Number.isNaN(startedAtRaw.getTime()) ? startedAtRaw : null;
  const lecturerFields = {
    specialization: specialization || null,
    bio: bio || null,
    phone: phone || null,
    photoUrl: photoUrl || null,
    status,
    statusChangedAt: new Date(),
    employmentType,
    startedAt,
    // Absent from the form means everything, which is what a tutor
    // created before this field has. The office narrows it deliberately.
    features: parseLecturerFeatures(body?.features),
    ...assignment,
  };

  const hashedPassword = await bcryptjs.hash(password, 10);
  const restoreUserId = typeof body?.restoreUserId === "string" ? body.restoreUserId.trim() : "";

  let user: { id: string; email: string; name: string | null; role: string; lecturer: { id: string } | null };

  if (restoreUserId) {
    /**
     * The admin confirmed, from the "this email belongs to a removed
     * account" error, that they want THAT account back rather than hunting
     * for it on /admin/security — one click instead of a trip through audit
     * history. Reusing the row (not hard-deleting it to free the email) keeps
     * whatever history it carries, same as every other restore in the app.
     */
    const removed = await unguardedPrisma.user.findUnique({ where: { id: restoreUserId } });
    if (!removed || !removed.deletedAt) {
      return NextResponse.json(
        { error: "That removed account could not be found anymore — it may already have been restored." },
        { status: 404 },
      );
    }
    if (removed.email !== email) {
      return NextResponse.json(
        { error: "That removed account's email no longer matches this form. Refresh and try again." },
        { status: 400 },
      );
    }

    const [restoredUser, lecturer] = await Promise.all([
      unguardedPrisma.user.update({
        where: { id: restoreUserId },
        data: { name, password: hashedPassword, role: "LECTURER", tenantId: gate.session.user.tenantId, deletedAt: null },
      }),
      unguardedPrisma.lecturer.upsert({
        where: { userId: restoreUserId },
        update: { ...lecturerFields, deletedAt: null },
        create: { userId: restoreUserId, ...lecturerFields },
      }),
    ]);

    await writeAudit(unguardedPrisma, {
      action: "restore",
      model: "User",
      recordId: restoredUser.id,
      after: toJsonValue(restoredUser),
      severity: "notice",
      summary: `Restored removed ${removed.role.toLowerCase()} account and converted to LECTURER: ${email}`,
    });

    user = { id: restoredUser.id, email: restoredUser.email, name: restoredUser.name, role: restoredUser.role, lecturer };
  } else {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json({ error: "Email already registered" }, { status: 409 });
    }

    /**
     * The guarded `findUnique` above hides a soft-deleted row entirely (see
     * prisma-guard.ts) — it returns null even though the email still sits on
     * a disk row and still trips the real Postgres unique index. Without
     * this, that collision surfaced as an opaque create-time crash (or,
     * after that crash was fixed, a flat "Email already registered" with
     * nothing in the tutor/student directory to show for it — the row is
     * deliberately hidden there too). `removedUserId` lets the form offer a
     * one-click "restore it" instead of sending the office hunting through
     * /admin/security for a needle in a haystack.
     */
    const removedMatch = await unguardedPrisma.user.findFirst({
      where: { email, deletedAt: { not: null } },
      select: { id: true, name: true, role: true },
    });
    if (removedMatch) {
      return NextResponse.json(
        {
          error: `This email belongs to a previously removed ${removedMatch.role.toLowerCase()} account (${removedMatch.name ?? "no name on file"}).`,
          removedUserId: removedMatch.id,
          removedRole: removedMatch.role,
          removedName: removedMatch.name,
        },
        { status: 409 },
      );
    }

    try {
      user = await prisma.user.create({
        data: {
          email,
          name,
          password: hashedPassword,
          role: "LECTURER",
          /**
           * SET EXPLICITLY. `User` is a global model, so the isolation extension
           * never stamps it — a tutor created without this line got a session with
           * no tenant, which in strict mode makes every query in their portal
           * throw, and the portal bounces them back to the sign-in form. That is
           * what "I created a tutor and their login does nothing" was.
           */
          tenantId: gate.session.user.tenantId,
          lecturer: { create: lecturerFields },
        },
        include: { lecturer: true },
      });
    } catch (error) {
      /**
       * The findUnique check above has a race: two near-simultaneous submits
       * (a slow network prompting a second tap, or a flaky-connection retry)
       * both pass it before either has committed, so the second one lands here
       * instead. Report it the same way the pre-check would have, rather than
       * crashing to an opaque 500 that told the office nothing — that opacity
       * is what turned one race into "tutor creation is broken", retried over
       * and over, each retry hitting the same unhandled crash.
       */
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "P2002"
      ) {
        return NextResponse.json({ error: "Email already registered" }, { status: 409 });
      }
      throw error;
    }
  }

  if (user.lecturer?.id && assignment.levels.length) {
    // Best-effort: the tutor account is already created at this point, so a
    // failure here should not make the office think the whole thing failed
    // and retry into the duplicate-email race above.
    await syncLecturerClasses(user.lecturer.id, assignment.levels).catch((error) =>
      console.error("Tutor account was created, but class sync failed:", { email, error }),
    );
  }

  if (user.lecturer?.id) {
    const { announceTutorBatches } = await import("@/lib/tutor-batch-notice");
    await announceTutorBatches({ lecturerId: user.lecturer.id }).catch((error) => console.error("Batch notice failed", error));
  }

  let welcomeEmailStatus: "queued" | "suppressed" | "failed" = "failed";
  try {
    const welcomeEmail = await sendTutorWelcomeEmail({
      tutorName: name,
      tutorEmail: email,
      temporaryPassword: password,
    });
    welcomeEmailStatus = welcomeEmail.status === "suppressed" ? "suppressed" : "queued";
  } catch (error) {
    console.error("Tutor account was created, but its welcome email could not be queued:", { email, error });
  }

  return NextResponse.json(
    {
      success: true,
      welcomeEmailStatus,
      lecturer: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        lecturerId: user.lecturer?.id || null,
        ...(welcomeEmailStatus === "queued" ? {} : { password }),
      },
    },
    { status: 201 },
  );
}

/**
 * PATCH — edit an existing tutor.
 *
 * This is the piece that was missing entirely: once a tutor was created their
 * assignment was frozen, so a class that changed hands mid-term could not be
 * recorded at all.
 */
export async function PATCH(request: NextRequest) {
  const gate = await requireCapability("staff");
  if (!gate.ok) return gate.response;

  const body = await request.json().catch(() => null);
  const lecturerId = typeof body?.lecturerId === "string" ? body.lecturerId : "";
  if (!lecturerId) {
    return NextResponse.json({ error: "lecturerId is required" }, { status: 400 });
  }

  const lecturer = await prisma.lecturer.findUnique({
    where: { id: lecturerId },
    include: { user: { select: { id: true, name: true } } },
  });
  if (!lecturer) {
    return NextResponse.json({ error: "Tutor not found" }, { status: 404 });
  }

  const data: Record<string, unknown> = {};
  if (typeof body.specialization === "string") data.specialization = body.specialization.trim() || null;
  if (typeof body.bio === "string") data.bio = body.bio.trim() || null;
  if (typeof body.phone === "string") data.phone = body.phone.trim() || null;
  if (typeof body.photoUrl === "string") data.photoUrl = body.photoUrl.trim() || null;

  // Employment terms and start date are plain record-keeping — they change
  // nothing about access, so they move independently of the status below.
  if (body.employmentType !== undefined) {
    if (body.employmentType === null || body.employmentType === "") {
      data.employmentType = null;
    } else if (isEmploymentType(body.employmentType)) {
      data.employmentType = body.employmentType;
    } else {
      return NextResponse.json({ error: "Unknown employment type" }, { status: 400 });
    }
  }
  if (body.startedAt !== undefined) {
    if (body.startedAt === null || body.startedAt === "") {
      data.startedAt = null;
    } else {
      const started = new Date(body.startedAt);
      if (Number.isNaN(started.getTime())) {
        return NextResponse.json({ error: "Invalid start date" }, { status: 400 });
      }
      data.startedAt = started;
    }
  }

  const previousStatus = readLecturerStatus(lecturer.status);
  let nextStatus = previousStatus;
  const statusChanged = body.status !== undefined && readLecturerStatus(body.status) !== previousStatus;

  if (body.status !== undefined) {
    if (!isLecturerStatus(body.status)) {
      return NextResponse.json({ error: "Unknown status" }, { status: 400 });
    }
    nextStatus = body.status;
    data.status = body.status;
    // Only stamped when the status actually moves, so the date answers "how
    // long has this held?" rather than "when was this row last touched?".
    if (statusChanged) data.statusChangedAt = new Date();
  }
  if (typeof body.statusNote === "string") data.statusNote = body.statusNote.trim() || null;

  /**
   * Which optional areas this tutor may reach. Only written when the key is
   * actually present, so a form that does not carry the checkboxes cannot
   * silently reset a tutor to "everything" — or to nothing.
   */
  if (body.features !== undefined) {
    data.features = parseLecturerFeatures(body.features);
  }

  // The assignment fields move as a set. Sending any one of them rewrites all
  // of them, so a half-submitted form can never leave a tutor assigned to a
  // branch at a level they no longer teach.
  const touchesAssignment = [
    "branchIds",
    "levels",
    "sessionSlots",
    "classTypes",
    "batches",
    "assignmentGroups",
    "pathways",
  ].some((key) => body[key] !== undefined);
  let assignment: ReturnType<typeof assignmentToData> | null = null;
  if (touchesAssignment) {
    assignment = assignmentToData(body);
    Object.assign(data, assignment);
  }

  const previousAssignment = readAssignment(lecturer);
  const updated = await prisma.lecturer.update({ where: { id: lecturerId }, data });

  if (assignment?.levels.length) {
    await syncLecturerClasses(lecturerId, assignment.levels);
  }

  if (touchesAssignment) {
    const { rehomeStudentsAfterTutorAssignmentChange } = await import("@/lib/tutor-rehome");
    await rehomeStudentsAfterTutorAssignmentChange({
      lecturerId,
      previous: previousAssignment,
      next: readAssignment(updated),
      tenantId: lecturer.tenantId ?? gate.session.user.tenantId ?? null,
    }).catch((error) => console.error("Tutor rehome after assignment change failed", { lecturerId, error }));
  }

  /**
   * Deactivating a tutor used to leave Student.tutorId pointing at them —
   * their card read "0 students" (class match stopped counting) while every
   * student profile still named them, and those students could not join the
   * live class the replacement tutor opened. Move everyone to the active
   * tutor teaching the same course, batch and level.
   */
  let rehomed: { moved: number; unlinked: number } | null = null;
  if (statusChanged && nextStatus === "inactive" && previousStatus !== "inactive") {
    rehomed = await rehomeStudentsAfterTutorDeactivation({
      lecturerId,
      tenantId: lecturer.tenantId ?? gate.session.user.tenantId ?? null,
    }).catch((error) => {
      console.error("Tutor rehome after deactivation failed", { lecturerId, error });
      return { moved: 0, unlinked: 0 };
    });
  }

  /**
   * Tell the tutor their status moved — except when it moved to inactive,
   * which is the one case where a portal notification reaches nobody: they can
   * no longer sign in to read it. That conversation belongs to the office.
   */
  if (statusChanged && nextStatus !== "inactive") {
    await notify({
      to: { userIds: [lecturer.user.id] },
      kind: KIND.announcement,
      severity: nextStatus === "on_leave" ? "warning" : "info",
      title: `Your tutor status is now ${LECTURER_STATUS_META[nextStatus].label.toLowerCase()}`,
      message:
        typeof body.statusNote === "string" && body.statusNote.trim()
          ? body.statusNote.trim()
          : LECTURER_STATUS_META[nextStatus].description,
      link: "/lecturer/dashboard",
      push: true,
    }).catch((error) => console.error("Status notification failed", error));
  }

  // Tell the tutor their timetable changed. Silently reassigning somebody and
  // letting them find out from a roster that no longer matches their class is
  // how a Monday morning goes wrong.
  if (touchesAssignment) {
    const branches = await prisma.branch.findMany({ select: { id: true, name: true } });
    const label = describeAssignment(
      readAssignment(updated),
      new Map(branches.map((branch) => [branch.id, branch.name])),
    );
    await notify({
      to: { userIds: [lecturer.user.id] },
      kind: KIND.announcement,
      severity: "info",
      title: "Your teaching assignment was updated",
      message: isAssigned(readAssignment(updated))
        ? `You are now assigned to ${label}. Your roster, timetable and attendance lists have already been updated.`
        : "Your class assignment was cleared. Contact the office before your next session.",
      link: "/lecturer/classes",
      push: true,
    }).catch((error) => console.error("Assignment notification failed", error));
  }

  // Name the batch to the tutor (bell, push, email). Deduped per tutor+batch,
  // so re-saving the same assignment never repeats it.
  let toldBatches: string[] = [];
  if (touchesAssignment) {
    const { announceTutorBatches } = await import("@/lib/tutor-batch-notice");
    const told = await announceTutorBatches({ lecturerId }).catch((error) => {
      console.error("Batch notice failed", error);
      return null;
    });
    toldBatches = told?.told ?? [];
  }

  return NextResponse.json({ success: true, toldBatches, rehomed });
}

export async function DELETE(request: NextRequest) {
  const gate = await requireCapability("staff");
  if (!gate.ok) return gate.response;

  const body = await request.json().catch(() => ({}));
  const lecturerIds: string[] = [];
  if (Array.isArray(body.lecturerIds)) {
    for (const id of body.lecturerIds) {
      if (typeof id === "string" && id.trim().length > 0) lecturerIds.push(id.trim());
    }
  } else if (typeof body.lecturerId === "string" && body.lecturerId.trim().length > 0) {
    lecturerIds.push(body.lecturerId.trim());
  }
  if (body.confirmation !== "DELETE TUTORS") {
    return NextResponse.json({ error: "Confirmation phrase DELETE TUTORS is required" }, { status: 400 });
  }
  if (lecturerIds.length === 0) return NextResponse.json({ error: "At least one tutor ID is required" }, { status: 400 });
  if (lecturerIds.length > 500) return NextResponse.json({ error: "Delete at most 500 tutors at a time" }, { status: 400 });

  const lecturers = await prisma.lecturer.findMany({
    where: { id: { in: lecturerIds } },
    select: { id: true, userId: true },
  });
  if (lecturers.length !== lecturerIds.length) return NextResponse.json({ error: "Tutor not found" }, { status: 404 });

  for (const lecturer of lecturers) {
    // Move named students onto a matching active tutor before the row goes —
    // wiping tutorId alone left profiles empty and live join broken.
    await rehomeStudentsAfterTutorDeactivation({
      lecturerId: lecturer.id,
      tenantId: gate.session.user.tenantId ?? null,
    }).catch((error) => console.error("Tutor rehome before delete failed", { lecturerId: lecturer.id, error }));
    await prisma.session.deleteMany({ where: { userId: lecturer.userId } });
    await prisma.student.updateMany({ where: { tutorId: lecturer.id }, data: { tutorId: null } });
    // Co-tutor links are a hard delete — the lecturer row is only soft-deleted
    // (prisma-guard), so a cascade never fires; a stale link would leave a
    // student shared onto a tutor who no longer exists.
    await prisma.studentCoTutor.deleteMany({ where: { lecturerId: lecturer.id } });
    await prisma.lecturer.delete({ where: { id: lecturer.id } });
    await prisma.user.delete({ where: { id: lecturer.userId } });
  }
  return NextResponse.json({ success: true, deleted: lecturers.length });
}

export const dynamic = "force-dynamic";
