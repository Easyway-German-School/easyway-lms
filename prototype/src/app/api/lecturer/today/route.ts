import { NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { dayKey } from "@/lib/class-sessions";
import { liveWhere } from "@/lib/live-presence";
import { instantToZonedParts } from "@/lib/school-time";
import { ASSESSMENT_TYPES } from "@/lib/grading";
import { topUpSeriesForStudent } from "@/lib/private-class-series";
import { lecturerCan } from "@/lib/lecturer-features";
import { pickFocusIndex, sittingNote, sittingStateAt, type SittingState } from "@/lib/tutor-today";
import {
  belongsToLecturer,
  isAssigned,
  readAssignment,
  studentsInGroup,
  studentWhereForLecturer,
  teachingGroups,
} from "@/lib/lecturer-assignment";

export const dynamic = "force-dynamic";

/**
 * EVERYTHING THE TUTOR'S DASHBOARD NEEDS TO ACT, IN ONE REQUEST.
 *
 * This route exists because of a click count. Taking a register was four clicks
 * and two dropdowns — find Tracking in the sidebar, open Attendance, pick the
 * class, pick the date — before a single student's name appeared, and every
 * other daily job started the same way. All four of those steps were the tutor
 * telling the portal something it already knew: who they teach, which of those
 * classes is sitting right now, and that "the date" means today.
 *
 * So the answer is computed here, once, server-side, and the dashboard opens on
 * it. `/api/live/state` already answers "am I live" for the panel that watches a
 * running class; this answers the different question of "what am I about to do",
 * which needs the whole teaching day rather than the open room.
 *
 * Nothing here is a new source of truth. The classes come from the admin-set
 * assignment (`teachingGroups`), the hours from `SLOT_DEFAULTS`, the register
 * from the same `(studentId, date)` key the register page writes — so the card
 * cannot drift from the pages it shortcuts.
 */
export async function GET() {
  try {
    const session = await requireAuthSession();
    if (!session?.user?.id || String(session.user.role ?? "").toLowerCase() !== "lecturer") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const lecturer = await prisma.lecturer.findUnique({
      where: { userId: session.user.id },
      select: {
        id: true,
        level: true,
        sessionSlot: true,
        branchId: true,
        branchIds: true,
        levels: true,
        sessionSlots: true,
        assignmentGroups: true,
        batches: true,
        features: true,
      },
    });
    if (!lecturer) {
      return NextResponse.json({ error: "Lecturer profile not found" }, { status: 404 });
    }

    // The school's own wall clock, not the server's. Vercel runs UTC; a 17:00
    // Lagos evening class would otherwise read as 16:00 and never be "on now".
    const now = new Date();
    const clock = instantToZonedParts(now);
    const assignment = readAssignment(lecturer);

    const activeBranches = await prisma.branch.findMany({
      where: { status: "active" },
      select: { id: true, name: true },
    });
    /**
     * A tutor with no class described by the office still gets a usable card as
     * long as students were named onto them individually — the roster, register
     * and marks all work off named students too. What they do not get is a
     * "class" to go live with, which is the honest answer rather than an empty
     * room.
     */
    const where = studentWhereForLecturer(assignment, lecturer.id);
    const roster = where
      ? (
          await prisma.student.findMany({
            where: { ...(where as Record<string, unknown>), status: "active" } as never,
            select: {
              id: true,
              branchId: true,
              level: true,
              sessionSlot: true,
              signupSet: true,
              tutorId: true,
              admission: true,
              classType: true,
              coTutors: { select: { lecturerId: true } },
            },
          })
        ).filter((student) => belongsToLecturer(assignment, lecturer.id, student))
      : [];

    // One class per BATCH the tutor has students in, so "Go live" on the card
    // names the batch ("A1 · Morning · October batch") and starts only that one.
    const groups = teachingGroups(
      assignment,
      new Map(activeBranches.map((branch) => [branch.id, branch.name])),
      // Rooms are per tutor (PR #149); without this, `isLive` below compares
      // against a room name the session route never opens.
      lecturer.id,
      roster,
    );

    const privateClasses = lecturerCan(lecturer.features, "private_classes")
      ? await (async () => {
          const seriesStudents = await prisma.privateClassSeries.findMany({
            where: {
              status: "active",
              student: { classType: "private", status: "active" },
              OR: [
                { lecturerId: lecturer.id },
                { lecturerId: null, student: { tutorId: lecturer.id } },
                { lecturerId: null, student: { coTutors: { some: { lecturerId: lecturer.id } } } },
              ],
            },
            select: { studentId: true },
            distinct: ["studentId"],
          });
          await Promise.all(seriesStudents.map(({ studentId }) => topUpSeriesForStudent(studentId, now)));

          const bookings = await prisma.privateClass.findMany({
            where: {
              status: { in: ["scheduled", "postponed"] },
              scheduledAt: {
                gte: new Date(now.getTime() - 6 * 60 * 60 * 1000),
                lt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
              },
              student: { classType: "private", status: "active" },
              OR: [
                { lecturerId: lecturer.id },
                { lecturerId: null, student: { tutorId: lecturer.id } },
                { lecturerId: null, student: { coTutors: { some: { lecturerId: lecturer.id } } } },
              ],
            },
            orderBy: { scheduledAt: "asc" },
            select: {
              id: true,
              studentId: true,
              scheduledAt: true,
              durationMinutes: true,
              topic: true,
              status: true,
              student: { select: { user: { select: { name: true } } } },
            },
          });
          return bookings.filter(
            (booking) => booking.scheduledAt.getTime() + booking.durationMinutes * 60_000 > now.getTime(),
          );
        })()
      : [];

    if (!roster.length && !isAssigned(assignment) && !privateClasses.length) {
      return NextResponse.json({
        assigned: false,
        message: "You have not been assigned a class yet. The school office sets this.",
        groups: [],
        privateClasses: [],
        focusKey: null,
        register: null,
        live: null,
        assessmentTypes: ASSESSMENT_TYPES,
        today: { dateKey: clock.dateKey, clock: clock.clock },
      });
    }

    const [marksToday, open] = await Promise.all([
      // "Is today's register already done?" — so the card can say so instead of
      // inviting a tutor to take the same register twice.
      prisma.attendance.count({
        where: { studentId: { in: roster.map((student) => student.id) }, date: dayKey(clock.dateKey) },
      }),
      prisma.liveClassSession.findFirst({
        where: { lecturerId: lecturer.id, ...liveWhere() },
        orderBy: { startedAt: "desc" },
        select: {
          id: true,
          title: true,
          joinCode: true,
          roomName: true,
          startedAt: true,
          kind: true,
          privateClassId: true,
        },
      }),
    ]);

    const states: SittingState[] = groups.map((group) =>
      sittingStateAt(group.sessionSlot, clock.clock, clock.weekday),
    );
    const focus = pickFocusIndex(states);

    return NextResponse.json({
      assigned: true,
      today: { dateKey: clock.dateKey, clock: clock.clock },
      privateClasses: privateClasses.map((privateClass) => ({
        id: privateClass.id,
        studentId: privateClass.studentId,
        studentName: privateClass.student.user.name ?? "Student",
        scheduledAt: privateClass.scheduledAt,
        durationMinutes: privateClass.durationMinutes,
        topic: privateClass.topic,
        status: privateClass.status,
      })),
      groups: groups.map((group, index) => ({
        key: group.key,
        label: group.label,
        branchName: group.branchName,
        level: group.level,
        sessionSlot: group.sessionSlot,
        batchRange: group.batchRange,
        // How many of this tutor's students sit in THIS group, so the card can
        // say "14 students" rather than the tutor's whole caseload.
        studentCount: studentsInGroup(group, roster).length,
        batch: group.batch,
        state: states[index],
        note: sittingNote(states[index], group.sessionSlot),
        // Reopens the room already running rather than starting a second one.
        isLive: open ? open.roomName === group.roomName : false,
      })),
      focusKey: focus >= 0 ? groups[focus].key : null,
      register: {
        total: roster.length,
        marked: marksToday,
        // Partial counts as not done: a tutor who saved half a register needs
        // the prompt, and re-saving is idempotent (the route upserts).
        takenToday: roster.length > 0 && marksToday >= roster.length,
      },
      live: open
        ? {
            id: open.id,
            title: open.title,
            joinCode: open.joinCode,
            startedAt: open.startedAt,
            kind: open.kind,
            privateClassId: open.privateClassId,
          }
        : null,
      assessmentTypes: ASSESSMENT_TYPES,
    });
  } catch (error) {
    console.error("Tutor today lookup failed", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
