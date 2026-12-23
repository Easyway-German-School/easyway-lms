import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  certificateEligibility,
  issueCertificateForStudent,
  toCertificateView,
} from "@/lib/certificates";
import { requiredDepositFor, tuitionFeeFor, receivedPaymentFilter } from "@/lib/payment";
import { buildLedger, ledgerIsPopulated } from "@/lib/finance/ledger";
import { parseCertificateTemplate } from "@/lib/certificate-template";

/**
 * A student's certificates, issuing the current level's on the way through.
 *
 * Issuing here rather than on a nightly job means a student who finishes on a
 * Friday has their certificate when they look for it, without the office having
 * to remember to run anything. `issueCertificateForStudent` is idempotent, so
 * the repeated visits this causes cannot mint duplicate serials.
 */

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await requireAuthSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const student = await prisma.student.findUnique({
    where: { userId: session.user.id as string },
    select: {
      id: true,
      level: true,
      classType: true,
      pathway: true,
      sessionSlot: true,
      admission: true,
      studentCode: true,
      createdAt: true,
      branch: { select: { name: true } },
      // The name and tutor are here for the LOCKED preview, not for any
      // certificate that exists: a student with nothing issued yet is still
      // shown their own document, sealed, with their real name on it. A
      // placeholder name would defeat the entire point of showing it.
      user: { select: { name: true } },
      tutor: { select: { user: { select: { name: true } } } },
      payments: {
        where: { ...receivedPaymentFilter(), deletedAt: null },
        select: { amount: true, level: true, description: true, createdAt: true, tuitionChargeId: true },
      },
      tuitionCharges: {
        where: { deletedAt: null },
        select: { id: true,         level: true,
        attempt: true, amount: true, waivedAmount: true, legacyArrears: true, historyStatus: true, historicalPaidAmount: true, createdAt: true, settledAt: true },
      },
    },
  });

  if (!student) {
    return NextResponse.json({ error: "Student not found" }, { status: 404 });
  }

  const feeLookup = { level: student.level, branch: student.branch?.name ?? null, classType: student.classType, pathway: student.pathway };
  const totalPaid = student.payments.reduce((sum, payment) => sum + payment.amount, 0);
  // The live balance. Each certificate's own provisional stamp is gated only on
  // debt through ITS level — a student still owing on an earlier level holds a
  // provisional certificate for it and everything after, but the level they are
  // CURRENTLY sitting (not yet finished, so not yet certified) never blocks a
  // certificate already earned for an earlier one. See outstandingThroughLevel.
  const ledger = buildLedger(student.tuitionCharges ?? [], totalPaid, undefined, student.payments);
  const outstanding = ledgerIsPopulated(ledger)
    ? ledger.lifetimeOutstanding
    : Math.max(0, tuitionFeeFor(feeLookup) - totalPaid);

  const admission =
    typeof student.admission === "object" && student.admission !== null
      ? (student.admission as Record<string, unknown>)
      : {};
  const batch = typeof admission.batch === "string" && admission.batch.trim() ? admission.batch : null;

  const eligibility = certificateEligibility({
    batch,
    totalPaid,
    requiredDeposit: requiredDepositFor(feeLookup),
    registeredAt: student.createdAt,
    sessionSlot: student.sessionSlot,
  });

  if (eligibility.eligible) {
    try {
      await issueCertificateForStudent(student.id);
    } catch (error) {
      // Issuing is a side effect of viewing this page, not the point of it —
      // a student whose record trips something unexpected here (an odd batch
      // string, a malformed ledger) must still see whatever certificates they
      // already hold instead of the whole page failing to load.
      console.error("Could not issue certificate for student", student.id, error);
    }
  }

  const rows = await prisma.certificate.findMany({
    where: { studentId: student.id },
    orderBy: { issuedAt: "desc" },
  });

  // The school's own wording and signatories. Sent with the certificates so
  // the page renders the same document the office approved in the editor,
  // rather than the built-in defaults it used to be hardcoded to.
  const templateRow = await prisma.certificateTemplate.findFirst({ where: { key: "default" } });

  return NextResponse.json({
    level: student.level,
    outstanding,
    pending: eligibility.eligible ? null : eligibility.reason,
    template: parseCertificateTemplate(templateRow?.settings),
    certificates: rows.map((row) => toCertificateView(row, ledger, outstanding)),
    // Everything the sealed preview needs to render the student's OWN
    // certificate before they have earned it.
    identity: {
      studentName: student.user?.name ?? "Student",
      studentCode: student.studentCode,
      branchName: student.branch?.name ?? null,
      tutorName: student.tutor?.user?.name ?? null,
      batch,
    },
  });
}
