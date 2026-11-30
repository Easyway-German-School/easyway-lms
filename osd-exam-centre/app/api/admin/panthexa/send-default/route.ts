import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAdminRequest } from "@/lib/admin-auth";
import { jsonRoute } from "@/lib/api-route";
import { DEFAULT_PANTHEXA_REGISTRATION_LINK } from "@/lib/config";
import { sendRegistrationLink } from "@/lib/journey";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Email the shared Panthexa registration URL to every live candidate who has
 * not yet received it — bulk manual send from /admin/registration-links.
 * Optional body: { link?, deadline?, onlyAdmitted? }.
 */
export const POST = jsonRoute(async (req: NextRequest) => {
  if (!(await isAdminRequest())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    link?: string;
    deadline?: string;
    onlyAdmitted?: boolean;
  };

  const link = String(body.link ?? DEFAULT_PANTHEXA_REGISTRATION_LINK).trim();
  if (!/^https?:\/\/\S+$/i.test(link)) {
    return NextResponse.json({ error: "That doesn't look like a valid registration link." }, { status: 400 });
  }

  let deadline: Date | null = null;
  if (body.deadline) {
    deadline = new Date(String(body.deadline));
    if (Number.isNaN(deadline.getTime())) {
      return NextResponse.json({ error: "Enter a valid deadline date." }, { status: 400 });
    }
  }

  const onlyAdmitted = body.onlyAdmitted !== false;
  const targets = await prisma.examBooking.findMany({
    where: {
      status: { notIn: ["cancelled", "no_show"] },
      registrationLinkSentAt: null,
      ...(onlyAdmitted ? { admittedAt: { not: null } } : {}),
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });

  let sent = 0;
  let failed = 0;
  for (const { id } of targets) {
    const result = await sendRegistrationLink(id, link, deadline);
    if (result.ok) sent++;
    else failed++;
  }

  return NextResponse.json({
    ok: true,
    link,
    matched: targets.length,
    sent,
    failed,
  });
});
