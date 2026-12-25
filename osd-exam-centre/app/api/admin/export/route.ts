import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAdminRequest } from "@/lib/admin-auth";
import { jsonRoute } from "@/lib/api-route";
import { toCsv } from "@/lib/csv";
import { deriveStatus } from "@/lib/candidate-status";
import { isFilter, matchesFilter, type Filter } from "@/lib/candidate-filters";

export const dynamic = "force-dynamic";

/**
 * Every candidate, every field — filtered exactly the way the dashboard's own
 * tabs are (`lib/candidate-filters.ts`), so "Export CSV" on the Paid tab is
 * the Paid tab, not a second opinion about who counts as paid.
 *
 * This is the office's own record of who booked and paid here. It has no
 * reach into ÖSD's Panthexa platform a candidate may separately register on —
 * `panthexaReference`/`registeredAt` below are only ever as current as the
 * office's own "Register a Panthexa candidate" keying-in, which is exactly
 * why this export exists: to see who's booked here but not yet reconciled
 * against Panthexa before a deadline closes.
 */

const COLUMNS = [
  "referenceCode", "invoiceNumber", "source",
  "fullName", "email", "phone",
  "dateOfBirth", "placeOfBirth", "countryOfBirth", "nationality", "gender",
  "addressLine", "city", "country",
  "idType", "idNumber", "idExpiry", "secondaryIdType", "isRepeatAttempt", "specialNeeds",
  "session", "level", "examDate", "modules", "express", "expressFee", "feeTotal",
  "status", "seatNumber",
  "paymentStatus", "paymentMethod", "amountReceived", "paidOn", "transferReference", "transferRejectedReason", "verifiedBy", "verifiedAt",
  "documentStatus", "documentRejectedReason", "passportPhotoUrl", "passportDataPageUrl",
  "panthexaReference", "registeredAt", "examRegistrationLink", "examRegistrationDeadline", "registrationLinkSentAt",
  "consentAcceptedAt",
  "infoConfirmedAt", "admittedAt", "examCompletedAt", "resultReleasedAt", "certificateReadyAt", "certificateDeliveredAt", "certificateCollection",
  "prepInterestAt", "addedByOffice",
  "createdAt",
];

function isoDate(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}
function isoDateTime(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

export const GET = jsonRoute(async (req: NextRequest) => {
  if (!(await isAdminRequest())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const raw = req.nextUrl.searchParams.get("filter") ?? "all";
  const filter: Filter = isFilter(raw) ? raw : "all";

  const rows = await prisma.examBooking.findMany({
    orderBy: { createdAt: "desc" },
    include: { session: { select: { title: true, level: true, startDate: true } } },
  });

  const matched = rows.filter((b) => matchesFilter({ ...b, derived: deriveStatus(b) }, filter));

  const csv = toCsv(
    matched.map((b) => ({
      referenceCode: b.referenceCode,
      invoiceNumber: b.invoiceNumber,
      source: b.source,
      fullName: b.fullName,
      email: b.email,
      phone: b.phone,
      dateOfBirth: isoDate(b.dateOfBirth),
      placeOfBirth: b.placeOfBirth,
      countryOfBirth: b.countryOfBirth,
      nationality: b.nationality,
      gender: b.gender,
      addressLine: b.addressLine,
      city: b.city,
      country: b.country,
      idType: b.idType,
      idNumber: b.idNumber,
      idExpiry: isoDate(b.idExpiry),
      secondaryIdType: b.secondaryIdType,
      isRepeatAttempt: b.isRepeatAttempt ? "yes" : "no",
      specialNeeds: b.specialNeeds,
      session: b.session.title,
      level: b.session.level,
      examDate: isoDate(b.session.startDate),
      modules: b.modules.join(" "),
      express: b.express ? "yes" : "no",
      expressFee: b.expressFee,
      feeTotal: b.feeTotal,
      status: b.status,
      seatNumber: b.seatNumber,
      paymentStatus: b.paymentStatus,
      paymentMethod: b.paymentMethod,
      amountReceived: b.amountReceived,
      paidOn: isoDate(b.paidOn),
      transferReference: b.transferReference,
      transferRejectedReason: b.transferRejectedReason,
      verifiedBy: b.verifiedBy,
      verifiedAt: isoDateTime(b.verifiedAt),
      documentStatus: b.documentStatus,
      documentRejectedReason: b.documentRejectedReason,
      passportPhotoUrl: b.passportPhotoUrl,
      passportDataPageUrl: b.passportDataPageUrl,
      panthexaReference: b.panthexaReference,
      registeredAt: isoDate(b.registeredAt),
      examRegistrationLink: b.examRegistrationLink,
      examRegistrationDeadline: isoDate(b.examRegistrationDeadline),
      registrationLinkSentAt: isoDateTime(b.registrationLinkSentAt),
      consentAcceptedAt: isoDateTime(b.consentAcceptedAt),
      infoConfirmedAt: isoDateTime(b.infoConfirmedAt),
      admittedAt: isoDateTime(b.admittedAt),
      examCompletedAt: isoDateTime(b.examCompletedAt),
      resultReleasedAt: isoDateTime(b.resultReleasedAt),
      certificateReadyAt: isoDateTime(b.certificateReadyAt),
      certificateDeliveredAt: isoDateTime(b.certificateDeliveredAt),
      certificateCollection: b.certificateCollection,
      prepInterestAt: isoDateTime(b.prepInterestAt),
      addedByOffice: b.addedByOffice ? "yes" : "no",
      createdAt: isoDateTime(b.createdAt),
    })),
    COLUMNS,
  );

  if (matched.length === 0) {
    return new NextResponse("No candidates matched this filter.", {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="candidates-${filter}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});
