import { handleSend, tutorReach } from "@/lib/score-sheet-access";

/** A tutor sends result reports to students, one or many at a time. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  return handleSend(request, await tutorReach());
}
