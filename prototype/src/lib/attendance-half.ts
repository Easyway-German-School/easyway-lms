import { prisma } from "@/lib/prisma";

/**
 * Which half of the day an attendance row belongs to.
 *
 * The database holds one row per student per date PER HALF (campus or online),
 * so that a hybrid student's two tutors can one day each keep their own mark.
 * Today every screen still reads one mark per day, so every save resolves to
 * exactly one half: the one already on that date if there is one, otherwise the
 * one matching how the student attends. Never write attendance without it.
 */
export type AttendanceHalf = "campus" | "online";

export function halfForDeliveryMode(deliveryMode: string | null | undefined): AttendanceHalf {
  return String(deliveryMode ?? "").trim().toLowerCase() === "online" ? "online" : "campus";
}

/** The half to write for each of these students on this date. */
export async function attendanceHalves(studentIds: string[], date: Date): Promise<(studentId: string) => string> {
  if (studentIds.length === 0) return () => "campus";
  const [students, existing] = await Promise.all([
    prisma.student.findMany({
      where: { id: { in: studentIds } },
      select: { id: true, deliveryMode: true },
    }),
    prisma.attendance.findMany({
      where: { studentId: { in: studentIds }, date },
      select: { studentId: true, deliveryHalf: true },
    }),
  ]);

  const halves = new Map<string, string>(
    students.map((student) => [student.id, halfForDeliveryMode(student.deliveryMode)]),
  );
  for (const id of studentIds) {
    const onDate = existing.filter((row) => row.studentId === id).map((row) => row.deliveryHalf);
    // A mark already there is corrected, not joined by a second one.
    if (onDate.length > 0 && !onDate.includes(halves.get(id) ?? "campus")) halves.set(id, onDate[0]);
  }

  return (studentId) => halves.get(studentId) ?? "campus";
}
