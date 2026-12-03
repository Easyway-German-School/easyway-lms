import { handlePdf, adminReach } from "@/lib/score-sheet-access";

/** The office downloads result reports as one PDF, a page per student. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  return handlePdf(request, await adminReach());
}
