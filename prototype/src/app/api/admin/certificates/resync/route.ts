import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { planCertificateResync, applyCertificateResync } from "@/lib/certificate-resync";

export const dynamic = "force-dynamic";

/**
 * Fix a certificate stuck disagreeing with the student's actual result.
 *
 * `issueCertificateForStudent` freezes a certificate's score the day it is
 * first issued; nothing recomputes it afterwards. Before this route, the only
 * way to correct one was a developer running scripts/resync-certificate-results.ts
 * by hand against production — this is that same check and fix, self-serve.
 *
 * PREVIEW IS THE DEFAULT, same shape as /api/admin/certificates/issue: a POST
 * with no `confirm` counts and lists what is wrong and writes nothing; a
 * second call with `confirm: true` applies it. Pass `studentId` to check just
 * one student (the common case — "this one student's certificate looks
 * wrong"); omit it to check every certificate in the school.
 */
export async function POST(request: Request) {
  const gate = await requireCapability("students");
  if (!gate.ok) return gate.response;

  const body = (await request.json().catch(() => ({}))) as { studentId?: unknown; confirm?: unknown };
  const studentId = typeof body.studentId === "string" && body.studentId ? body.studentId : undefined;

  const plan = await planCertificateResync({ studentId });

  if (body.confirm !== true) {
    return NextResponse.json({
      preview: true,
      wrong: plan.toFix.length,
      alreadyCorrect: plan.unchanged,
      noLiveSource: plan.noLiveSource,
      sample: plan.toFix.slice(0, 25),
    });
  }

  await applyCertificateResync(plan.toFix);

  return NextResponse.json({
    preview: false,
    fixed: plan.toFix.length,
    alreadyCorrect: plan.unchanged,
    noLiveSource: plan.noLiveSource,
    sample: plan.toFix.slice(0, 25),
  });
}
