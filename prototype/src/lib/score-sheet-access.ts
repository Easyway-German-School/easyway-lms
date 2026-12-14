import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuthSession } from "@/lib/auth";
import { requireCapability, scopedBranchIds } from "@/lib/admin-roles";
import { resolveRoster, UNASSIGNED_MESSAGE } from "@/lib/lecturer-roster";
import { buildReports, readCourseDates, readStudentIds, sendReports } from "@/lib/score-sheet-server";
import { buildResultReportPdf, pdfResponse, reportFileName } from "@/lib/result-report-pdf";
import { loadResultReportTemplate } from "@/lib/result-report-template-server";

/**
 * Who may reach which students in the gradebook, and the two things both
 * audiences do with them: download reports and send them.
 *
 * A tutor's reach is their roster. An admin's is every active student in the
 * branches they look after. Ids from a request body are only ever INTERSECTED
 * with that reach, never added to it.
 */

/** The most reports one request will build or send. */
const MAX_PER_REQUEST = 300;

export type Reach =
  | { ok: true; userId: string; lecturerId: string | null; studentIds: string[] }
  | { ok: false; response: Response };

export async function tutorReach(): Promise<Reach> {
  const session = await requireAuthSession();
  const role = String(session?.user?.role ?? "").toLowerCase();
  const userId = session?.user?.id;
  if (!userId || (role !== "lecturer" && role !== "admin")) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const roster = await resolveRoster(userId);
  if (!roster.ok) {
    const message =
      roster.reason === "unassigned"
        ? UNASSIGNED_MESSAGE
        : "No tutor profile is attached to this account. The office can fix this from Tutors.";
    return { ok: false, response: NextResponse.json({ assigned: false, rows: [], message, error: message }, { status: 403 }) };
  }
  return { ok: true, userId, lecturerId: roster.lecturerId, studentIds: roster.students.map((s) => s.id) };
}

export async function adminReach(): Promise<Reach> {
  const gate = await requireCapability("exams");
  if (!gate.ok) return { ok: false, response: gate.response };
  const branchIds = scopedBranchIds(gate.admin);
  const students = await prisma.student.findMany({
    where: { status: "active", ...(branchIds ? { branchId: { in: branchIds } } : {}) },
    select: { id: true },
  });
  return { ok: true, userId: gate.session.user.id, lecturerId: null, studentIds: students.map((s) => s.id) };
}

async function requestedIds(request: Request, reach: Extract<Reach, { ok: true }>) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const allowed = new Set(reach.studentIds);
  const ids = readStudentIds(body).filter((id) => allowed.has(id));
  if (ids.length === 0) {
    return { error: NextResponse.json({ error: "Choose at least one of your students." }, { status: 400 }) };
  }
  if (ids.length > MAX_PER_REQUEST) {
    return {
      error: NextResponse.json(
        { error: `Choose ${MAX_PER_REQUEST} students or fewer at a time. Filter by level or batch.` },
        { status: 400 },
      ),
    };
  }
  return { ids, body };
}

export async function schoolNameFor(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { tenant: { select: { brandName: true } } },
  });
  return user?.tenant?.brandName ?? null;
}

export async function handleSend(request: Request, reach: Reach): Promise<Response> {
  if (!reach.ok) return reach.response;
  const asked = await requestedIds(request, reach);
  if ("error" in asked) return asked.error!;
  const summary = await sendReports({
    studentIds: asked.ids,
    senderUserId: reach.userId,
    dates: readCourseDates(asked.body),
    resend: asked.body?.resend === true,
  });
  return NextResponse.json(summary);
}

export async function handlePdf(request: Request, reach: Reach): Promise<Response> {
  if (!reach.ok) return reach.response;
  const asked = await requestedIds(request, reach);
  if ("error" in asked) return asked.error!;
  const { reports } = await buildReports(asked.ids, readCourseDates(asked.body));
  if (reports.length === 0) {
    return NextResponse.json({ error: "None of these students has all their marks in yet." }, { status: 400 });
  }
  const [schoolName, template] = await Promise.all([
    schoolNameFor(reach.userId),
    loadResultReportTemplate(),
  ]);
  const bytes = await buildResultReportPdf(reports, { schoolName, template });
  return pdfResponse(bytes, reportFileName(reports));
}
