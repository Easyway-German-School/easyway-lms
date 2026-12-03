import { NextResponse } from "next/server";
import { adminReach } from "@/lib/score-sheet-access";
import { listSheetRows } from "@/lib/score-sheet-server";

/**
 * Every active student's gradebook line, for the office to preview, download and
 * send result reports. Read-only on the marks: those are the tutor's to enter.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const reach = await adminReach();
  if (!reach.ok) return reach.response;
  return NextResponse.json({ assigned: true, rows: await listSheetRows(reach.studentIds) });
}
