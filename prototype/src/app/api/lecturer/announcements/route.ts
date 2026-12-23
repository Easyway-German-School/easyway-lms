import { NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { KIND, notify } from "@/lib/notify";
import {
  belongsToLecturer,
  describeAssignment,
  isAssigned,
  readAssignment,
  studentWhereForLecturer,
  type AssignmentSource,
} from "@/lib/lecturer-assignment";

export const dynamic = "force-dynamic";

/**
 * A tutor telling their class something.
 *
 * Scoping is the whole point of this route. A tutor may only reach the cohort
 * they actually teach — their own branch, level and sitting, the same grouping
 * the roster and the attendance register use — plus anyone assigned to them as
 * a private student. The audience is resolved here from the tutor's own record
 * and never from the request body, so a crafted POST cannot broadcast to the
 * school.
 *
 * GET returns what they have sent, with how many have read it. That read count
 * is only meaningful because notify() fans a send out per recipient.
 */

type Audience = "cohort" | "student";

async function resolveLecturer(userId: string) {
  return prisma.lecturer.findUnique({
    where: { userId },
    include: { branch: { select: { id: true, name: true } } },
  });
}

/**
 * Every student this tutor is allowed to address.
 *
 * Read through the shared helper like the roster, the register and the
 * gradebook. This route used to build its own clause from the three legacy
 * primary columns — one branch, one level, one sitting — so a tutor assigned
 * to two levels could only ever announce to the first of them, and the other
 * class turned up to a room nobody had told them about.
 */
async function reachableStudents(lecturer: AssignmentSource & { id: string }) {
  const assignment = readAssignment(lecturer);
  const where = studentWhereForLecturer(assignment, lecturer.id);
  if (!where) return [];

  const rows = await prisma.student.findMany({
    where: { ...(where as Record<string, unknown>), status: "active" } as never,
    select: {
      id: true,
      branchId: true,
      level: true,
      sessionSlot: true,
      signupSet: true,
      classType: true,
      deliveryMode: true,
      admission: true,
      tutorId: true,
      coTutors: { select: { lecturerId: true } },
      user: { select: { name: true, email: true } },
    },
    orderBy: { user: { name: "asc" } },
  });

  return rows.filter((student) => belongsToLecturer(assignment, lecturer.id, student));
}

export async function GET() {
  const session = await requireAuthSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const lecturer = await resolveLecturer(session.user.id);
  if (!lecturer) return NextResponse.json({ error: "Lecturer profile not found" }, { status: 404 });

  const students = await reachableStudents(lecturer);

  const sent = await prisma.notification.findMany({
    where: { senderId: session.user.id, channel: { not: "email" } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { batchId: true, title: true, message: true, severity: true, createdAt: true, readAt: true },
  });

  // Fold the fanned-out rows back into one line per send.
  const byBatch = new Map<
    string,
    { batchId: string; title: string; message: string; severity: string; createdAt: string; sentTo: number; readBy: number }
  >();
  for (const row of sent) {
    const key = row.batchId ?? `${row.createdAt.toISOString()}-${row.title}`;
    const existing = byBatch.get(key);
    if (existing) {
      existing.sentTo += 1;
      if (row.readAt) existing.readBy += 1;
    } else {
      byBatch.set(key, {
        batchId: key,
        title: row.title,
        message: row.message,
        severity: row.severity,
        createdAt: row.createdAt.toISOString(),
        sentTo: 1,
        readBy: row.readAt ? 1 : 0,
      });
    }
  }

  // Somebody to talk to is what "assigned" means here — a tutor given one
  // named student has an audience, and a compose box that refuses to open for
  // them is the same bug as an empty roster.
  const branches = await prisma.branch.findMany({ select: { id: true, name: true } });
  const cohortDescription = describeAssignment(
    readAssignment(lecturer),
    new Map(branches.map((branch) => [branch.id, branch.name])),
  );

  return NextResponse.json({
    assigned: students.length > 0,
    cohortLabel: isAssigned(readAssignment(lecturer))
      ? cohortDescription
      : `${students.length} student${students.length === 1 ? "" : "s"} assigned to you`,
    students: students.map((s) => {
      const admission =
        typeof s.admission === "object" && s.admission !== null
          ? (s.admission as Record<string, unknown>)
          : {};
      return {
        id: s.id,
        name: s.user.name ?? s.user.email,
        level: s.level,
        sessionSlot: s.sessionSlot,
        classType: s.classType,
        deliveryMode: s.deliveryMode,
        batch: typeof admission.batch === "string" ? admission.batch : null,
      };
    }),
    history: [...byBatch.values()],
  });
}

export async function POST(request: Request) {
  const session = await requireAuthSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const lecturer = await resolveLecturer(session.user.id);
  if (!lecturer) return NextResponse.json({ error: "Lecturer profile not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const audience: Audience = body.audience === "student" ? "student" : "cohort";
  const urgent = body.urgent === true;
  const studentIds = Array.isArray(body.studentIds)
    ? (body.studentIds as unknown[]).filter((id): id is string => typeof id === "string")
    : [];

  if (!title || !message) {
    return NextResponse.json({ error: "A title and a message are both required" }, { status: 400 });
  }
  if (title.length > 120) {
    return NextResponse.json({ error: "Keep the title under 120 characters" }, { status: 400 });
  }

  const reachable = await reachableStudents(lecturer);
  if (reachable.length === 0) {
    return NextResponse.json(
      { error: "You have no students yet. Set your branch, level and session under Customise my classes." },
      { status: 400 },
    );
  }

  // Whatever the body asked for, intersect it with what this tutor may reach.
  const allowed = new Set(reachable.map((s) => s.id));
  const targets =
    audience === "student" ? studentIds.filter((id) => allowed.has(id)) : reachable.map((s) => s.id);

  if (targets.length === 0) {
    return NextResponse.json(
      { error: "Pick at least one student from your own class" },
      { status: 400 },
    );
  }

  const result = await notify({
    to: { studentIds: targets },
    kind: KIND.lecturerMessage,
    severity: urgent ? "warning" : "info",
    title,
    message,
    link: "/notifications",
    senderId: session.user.id,
    // Urgent already pushes by virtue of its severity; this makes the ordinary
    // case reach a phone too, which is the point of a class announcement.
    push: true,
  });

  return NextResponse.json({
    success: true,
    sentTo: result.created,
    pushed: result.pushed,
  });
}
