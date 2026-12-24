import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireCapability } from "@/lib/admin-roles";
import { buildCsv, csvDateStamp } from "@/lib/csv";
import { phoneForSheet } from "@/lib/phone-display";

/**
 * Every ÖSD/telc candidate on this school's own booking record, as a CSV —
 * filtered the same way the stat tiles on `/admin/exams` are, so clicking
 * "Paid" exports exactly the people counted there, not the whole roster.
 *
 * This is the school's own record of who booked and paid here — it has no
 * reach into the awarding body's registration site candidates are sent to
 * afterwards (passport, DOB etc. live there, not in this database), which is
 * exactly why the office needs this sheet: to chase the gap between the two.
 */

export const dynamic = "force-dynamic";

function isoDate(value: Date | null | undefined): string {
  return value ? value.toISOString().slice(0, 10) : "";
}

export async function GET(request: Request) {
  const gate = await requireCapability("exams");
  if (!gate.ok) return gate.response;

  const url = new URL(request.url);
  const payment = url.searchParams.get("payment") ?? "all"; // all | unpaid | paid | waived
  const statusParam = url.searchParams.get("status") ?? "all"; // all | active | registered | confirmed | completed | cancelled | no_show
  const examId = url.searchParams.get("examId");

  const where: Record<string, unknown> = {};
  if (examId) where.examId = examId;
  if (payment !== "all") where.paymentStatus = payment;
  if (statusParam === "active") where.status = { not: "cancelled" };
  else if (statusParam !== "all") where.status = statusParam;

  const registrations = await prisma.examRegistration.findMany({
    where,
    orderBy: { createdAt: "asc" },
    include: {
      exam: { select: { name: true, examBody: true, level: true, fee: true, branch: { select: { name: true } } } },
      student: {
        select: {
          studentCode: true,
          user: { select: { name: true, email: true } },
          profile: {
            select: {
              phone: true,
              dateOfBirth: true,
              gender: true,
              nationality: true,
              govIdType: true,
              govIdNumber: true,
              visaStatus: true,
              passportNumber: true,
              passportExpiry: true,
              addressLine: true,
              city: true,
              stateRegion: true,
              country: true,
            },
          },
        },
      },
    },
  });

  const headers = [
    "Seat number",
    "Candidate name",
    "Email",
    "Phone",
    "Student code",
    "Sitting",
    "Awarding body",
    "Level",
    "Exam date",
    "Centre",
    "Registration status",
    "Payment status",
    "Payment reference",
    "Amount paid",
    "Fee",
    "Date of birth",
    "Gender",
    "Nationality",
    "Gov. ID type",
    "Gov. ID number",
    "Passport number",
    "Passport expiry",
    "Visa status",
    "Address",
    "City",
    "State/Region",
    "Country",
    "Notes",
    "Registered on",
  ];

  const rows = registrations.map((r) => {
    const profile = r.student?.profile;
    return [
      r.seatNumber ?? "",
      r.candidateName ?? r.student?.user?.name ?? "",
      r.candidateEmail ?? r.student?.user?.email ?? "",
      phoneForSheet(r.candidatePhone ?? profile?.phone ?? ""),
      r.student?.studentCode ?? "",
      r.examName ?? r.exam?.name ?? "",
      r.exam?.examBody ?? "",
      r.exam?.level ?? "",
      isoDate(r.examDate),
      r.exam?.branch?.name ?? "",
      r.status,
      r.paymentStatus,
      r.paymentReference ?? "",
      r.amountPaid ?? "",
      r.exam?.fee ?? "",
      isoDate(profile?.dateOfBirth ?? null),
      profile?.gender ?? "",
      profile?.nationality ?? "",
      profile?.govIdType ?? "",
      profile?.govIdNumber ?? "",
      profile?.passportNumber ?? "",
      isoDate(profile?.passportExpiry ?? null),
      profile?.visaStatus ?? "",
      profile?.addressLine ?? "",
      profile?.city ?? "",
      profile?.stateRegion ?? "",
      profile?.country ?? "",
      r.notes ?? "",
      isoDate(r.createdAt),
    ];
  });

  if (rows.length === 0) {
    return new NextResponse("No candidates matched this filter.", {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const slug = payment !== "all" ? payment : statusParam !== "all" ? statusParam : "all";
  return new NextResponse(buildCsv(headers, rows), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="candidates-${slug}-${csvDateStamp()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
