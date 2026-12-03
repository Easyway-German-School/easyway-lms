import { NextRequest, NextResponse } from "next/server";
import { tutorReach } from "@/lib/score-sheet-access";
import { listSheetRows, saveMark } from "@/lib/score-sheet-server";

/**
 * The tutor's gradebook: their own roster, nine mark columns per student.
 *
 * Marks are saved one cell at a time, so a phone locking halfway down a class
 * of thirty loses one cell rather than the lot. Nothing is announced to the
 * student here; that happens when the result report is sent (./send).
 */

export const dynamic = "force-dynamic";

export async function GET() {
  const reach = await tutorReach();
  if (!reach.ok) return reach.response;
  return NextResponse.json({ assigned: true, rows: await listSheetRows(reach.studentIds) });
}

export async function PATCH(request: NextRequest) {
  const reach = await tutorReach();
  if (!reach.ok) return reach.response;

  const body = (await request.json().catch(() => null)) as {
    studentId?: unknown;
    field?: unknown;
    value?: unknown;
  } | null;
  const studentId = typeof body?.studentId === "string" ? body.studentId : "";

  // The id comes straight off the request body, so it is checked against the roster.
  if (!reach.studentIds.includes(studentId)) {
    return NextResponse.json({ error: "That student is not in your class." }, { status: 403 });
  }

  const result = await saveMark({
    studentId,
    field: body?.field,
    value: body?.value,
    lecturerId: reach.lecturerId as string,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ row: result.row });
}
