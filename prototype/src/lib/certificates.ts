import { randomBytes } from "crypto";

import { prisma } from "@/lib/prisma";
import { awardFor, hasPassed, courseworkAverage, type Award } from "@/lib/grading";
import { SESSION_MONTHS, sessionDurationMonths } from "@/lib/levels";
import { receivedPaymentFilter, requiredDepositFor, tuitionFeeFor } from "@/lib/payment";
import { buildLedger, ledgerIsPopulated, outstandingThroughLevel, type Ledger } from "@/lib/finance/ledger";
import { resolveBatchWindow } from "@/lib/batch";
import { KIND, notify } from "@/lib/notify";
import { runUnscoped } from "@/lib/tenant/context";
import { Prisma } from "@prisma/client";

/**
 * Certificates.
 *
 * Everyone who sits a session gets one at the end of the two months. Passing
 * decides the KIND, never whether a document exists:
 *
 *   achievement  reached the pass mark — "Certificate of Achievement",
 *                banded Distinction / Merit / Pass
 *   completion   attended but did not reach it — "Certificate of Completion",
 *                which records the level studied and the session attended
 *
 * Nothing on either document says "failed". A student who put eight weeks in
 * and missed the mark has still completed a course of study, and a school that
 * hands them nothing loses them to the competitor who would have.
 *
 * The PROVISIONAL stamp is the one lever tuition has over the document, and it
 * is computed from the LIVE balance every time the certificate is rendered —
 * never frozen at issue. A student who clears their balance in month three gets
 * a clean certificate on the next reload, which is exactly the incentive the
 * pay-in-full offer promises. See `src/lib/pay-in-full.ts`.
 */

export type CertificateKind = "achievement" | "completion";

export const CERTIFICATE_TITLES: Record<CertificateKind, string> = {
  achievement: "Certificate of Achievement",
  completion: "Certificate of Completion",
};

/** How the student's result is described in the body copy. */
export function citationFor(kind: CertificateKind, level: string, award: Award): string {
  if (kind === "achievement") {
    const suffix = award === "pass" ? "" : ` ${award === "distinction" ? "with Distinction" : "with Merit"}`;
    return `has satisfied the examiners in the ${level} course of German language study and is awarded this certificate${suffix}.`;
  }
  return `has completed the ${level} course of German language study, having attended and participated throughout the session.`;
}

/**
 * Whether this student's session is over.
 *
 * Derived from the batch month on the admission payload, the same way the
 * timetable generator and the promotion report derive it. Deriving it a fourth
 * way would let the certificate disagree with the calendar about whether
 * classes have finished.
 */
/**
 * The two dates a certificate states: when this student started the level and
 * when they finished it.
 *
 * Derived from the batch month and SESSION_MONTHS — the same pair the
 * timetable, the promotion report and `sessionIsComplete` all derive from, so
 * the certificate cannot disagree with the calendar about when the course ran.
 *
 * The start is the first of the batch month; the end is the last day of the
 * month the session finishes in. Returns nulls for a student with no batch
 * recorded, and the document then omits the line rather than printing a guess.
 */
export function courseWindow(
  batch: string | null,
  now = new Date(),
  registeredAt: Date | null = null,
  sessionSlot: string | null = null,
): { start: Date | null; end: Date | null } {
  const window = resolveBatchWindow(batch, { registeredAt, now, months: sessionDurationMonths(sessionSlot) });
  if (!window) return { start: null, end: null };
  return { start: window.startsOn, end: window.endsOn };
}

export function sessionIsComplete(
  batch: string | null,
  now = new Date(),
  registeredAt: Date | null = null,
  sessionSlot: string | null = null,
): boolean {
  const months = sessionDurationMonths(sessionSlot);
  const window = resolveBatchWindow(batch, { registeredAt, now, months });
  if (!window) return false;
  return window.monthsElapsed >= months;
}

export type Eligibility =
  | { eligible: true }
  | { eligible: false; reason: string };

/**
 * Two conditions, both about whether there is anything to certify.
 *
 * The deposit matters because a registration-only student never started class —
 * certifying them would put the school's name to eight weeks that did not
 * happen. It is NOT a payment gate on the full fee: a student who deposited and
 * still owes the balance gets their certificate, stamped provisional.
 */
export function certificateEligibility(input: {
  batch: string | null;
  totalPaid: number;
  requiredDeposit: number;
  now?: Date;
  /** When the student registered — decides which occurrence of the batch month. */
  registeredAt?: Date | null;
  sessionSlot?: string | null;
}): Eligibility {
  if (!sessionIsComplete(input.batch, input.now, input.registeredAt ?? null, input.sessionSlot ?? null)) {
    return {
      eligible: false,
      reason: `Your ${sessionDurationMonths(input.sessionSlot)}-month session is still running. Certificates are issued at the end of it.`,
    };
  }
  if (input.totalPaid < input.requiredDeposit) {
    return {
      eligible: false,
      reason: "Certificates are issued to students who started classes. Please pay your tuition deposit first.",
    };
  }
  return { eligible: true };
}

/**
 * A short, unguessable verification code.
 *
 * The serial counts up and is meant to be readable, which also makes it
 * guessable — anyone could walk the sequence and read every student's result
 * off the public verify page. The code is what /verify actually accepts.
 * Ambiguous characters are left out so a code copied off a printed certificate
 * by hand still resolves.
 */
function makeVerifyCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(10);
  let code = "";
  for (let i = 0; i < 10; i++) {
    code += alphabet[bytes[i] % alphabet.length];
    if (i === 4) code += "-";
  }
  return code;
}

/**
 * EW/CERT/2026/A1/0007 — sequential within year and level.
 *
 * `serial` is a GLOBALLY unique column (schema.prisma), shared across every
 * tenant and even the pre-tenant legacy rows (tenantId null) — there is no
 * per-tenant partition of the serial space, because the printed number has to
 * mean something to a human reading it, not to our row count. Counting
 * through the ordinary tenant-scoped client therefore undercounts: a tenant
 * with 30 of its own certificates but 99 older untenanted ones sharing the
 * same "EW" prefix always computes "0031" and collides with a serial some
 * other row already holds — which fails on every single call forever, not
 * just once, because the count never changes. The count has to run unscoped
 * to see the whole space the uniqueness constraint actually spans.
 */
async function makeSerial(level: string, now: Date): Promise<string> {
  const year = now.getFullYear();
  const prefix = `EW/CERT/${year}/${level.toUpperCase()}/`;
  const issuedThisYear = await runUnscoped(
    "certificate serials are numbered against a globally-unique column, not a per-tenant one",
    () => prisma.certificate.count({ where: { level: level.toUpperCase(), serial: { startsWith: prefix } } }),
  );
  return `${prefix}${String(issuedThisYear + 1).padStart(4, "0")}`;
}

export type IssueResult =
  | { issued: true; certificateId: string; created: boolean }
  | { issued: false; reason: string };

/**
 * Issue this student's certificate for the level they are currently sitting.
 *
 * Idempotent: the unique index on (studentId, level) means re-running returns
 * the existing row instead of minting a second serial for the same course. That
 * matters because this runs on every visit to the certificates page — a student
 * refreshing must not spawn a numbered document each time.
 */
export async function issueCertificateForStudent(
  studentId: string,
  opts: { now?: Date } = {},
): Promise<IssueResult> {
  const now = opts.now ?? new Date();

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      level: true,
      classType: true,
      pathway: true,
      sessionSlot: true,
      studentCode: true,
      admission: true,
      // Anchors which occurrence of the batch month this student's course ran
      // in — see lib/batch.ts.
      createdAt: true,
      user: { select: { name: true } },
      branch: { select: { name: true } },
      tutor: { select: { user: { select: { name: true } } } },
      grades: {
        where: { examId: null },
        orderBy: { createdAt: "desc" },
        select: { score: true, type: true },
      },
      payments: {
        where: { ...receivedPaymentFilter(), deletedAt: null },
        select: { amount: true, level: true, description: true, createdAt: true, tuitionChargeId: true },
      },
      tuitionCharges: {
        where: { deletedAt: null },
        select: { id: true, level: true, attempt: true, amount: true, waivedAmount: true, legacyArrears: true, historyStatus: true, historicalPaidAmount: true, createdAt: true, settledAt: true },
      },
    },
  });

  if (!student) return { issued: false, reason: "Student not found" };

  const level = student.level.toUpperCase();
  const admission =
    typeof student.admission === "object" && student.admission !== null
      ? (student.admission as Record<string, unknown>)
      : {};
  const batch = typeof admission.batch === "string" && admission.batch.trim() ? admission.batch : null;

  const feeLookup = { level, branch: student.branch?.name ?? null, classType: student.classType, pathway: student.pathway };
  const totalPaid = student.payments.reduce((sum, payment) => sum + payment.amount, 0);
  const ledger = buildLedger(student.tuitionCharges ?? [], totalPaid, now, student.payments);

  const eligibility = certificateEligibility({
    batch,
    totalPaid,
    requiredDeposit: requiredDepositFor(feeLookup),
    now,
    registeredAt: student.createdAt,
    sessionSlot: student.sessionSlot,
  });
  if (!eligibility.eligible) return { issued: false, reason: eligibility.reason };

  const existing = await prisma.certificate.findUnique({
    where: { studentId_level: { studentId: student.id, level } },
    select: { id: true },
  });
  if (existing) return { issued: true, certificateId: existing.id, created: false };

  // The same weighted figure the student sees on their results page and the
  // tutor sees in the gradebook: newest mark per skill, exam
  // sittings excluded (they are certified as pass/fail, not averaged in).
  const latestPerSkill = new Map<string, { type: string; score: number }>();
  for (const grade of student.grades) {
    if (!latestPerSkill.has(grade.type)) {
      latestPerSkill.set(grade.type, { type: grade.type, score: grade.score });
    }
  }
  // A result report that has been sent for this level is the official figure.
  const sheet = await prisma.scoreSheet.findUnique({
    where: { studentId_level: { studentId: student.id, level } },
    select: { report: true, reportSentAt: true },
  });
  const reported = sheet?.reportSentAt ? (sheet.report as { total?: unknown } | null)?.total : null;
  const averageScore = typeof reported === "number" ? reported : courseworkAverage([...latestPerSkill.values()]);
  const passed = hasPassed(averageScore);
  const award = awardFor(averageScore);

  // Gated on debt through THIS level only — a balance on the level the student
  // is now sitting (not yet finished, so not yet certified) must not stamp the
  // certificate just earned for the level before it. See outstandingThroughLevel.
  const outstandingAtIssue = ledgerIsPopulated(ledger)
    ? outstandingThroughLevel(ledger, level)
    : Math.max(0, tuitionFeeFor(feeLookup) - totalPaid);
  const { start: courseStart, end: courseEnd } = courseWindow(batch, now, student.createdAt, student.sessionSlot);

  // The serial count above is read-then-write against a column two concurrent
  // issuances (this student's own double-click, the nightly job and a live
  // page load landing in the same instant) can both read before either
  // writes. Rather than lock the whole table over what is a rare race, retry
  // with a freshly recounted serial on the one error that race produces.
  let certificate: { id: string };
  for (let attempt = 0; ; attempt += 1) {
    try {
      certificate = await prisma.certificate.create({
        data: {
          studentId: student.id,
          kind: passed ? "achievement" : "completion",
          level,
          award,
          serial: await makeSerial(level, now),
          verifyCode: makeVerifyCode(),
          averageScore,
          passed,
          studentName: student.user?.name ?? "Student",
          studentCode: student.studentCode,
          branchName: student.branch?.name ?? null,
          tutorName: student.tutor?.user?.name ?? null,
          batch,
          outstandingAtIssue,
          // Snapshotted like every other field here: a student who repeats the
          // level or moves batch must not change the dates on a document already
          // printed and in somebody's hand.
          courseStart,
          courseEnd,
          issuedAt: now,
        },
        select: { id: true },
      });
      break;
    } catch (error) {
      const isSerialCollision =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" &&
        (error.meta?.target as string[] | undefined)?.includes("serial");
      if (!isSerialCollision || attempt >= 5) throw error;
    }
  }

  // Every issuance path (a student's own first visit to /certificates, the
  // nightly-equivalent cron, admin's bulk issue) runs through here, so this is
  // the one place that has to fire the "it's ready" notice. Before this, only
  // the admin bulk-issue route notified — which meant the ordinary case, a
  // student's own visit auto-minting their certificate, told nobody. A
  // certificate existing with no one told about it is indistinguishable, from
  // the student's side, from the certificate "not loading".
  await notify({
    to: { studentIds: [student.id] },
    kind: KIND.certificateIssued,
    title: "Your certificate is ready",
    message: `Your ${level} certificate has been issued.`,
    emailBody: `Your ${level} certificate has been issued. Open it from the Certificates page to view, print or share it — it carries a serial and a verification link an employer or consulate can check.`,
    // Straight to the document, celebration on — not the list page the
    // student then has to find it from.
    link: `/certificates/${certificate.id}?new=1`,
    push: true,
    dedupeKey: `certificate.issued:${certificate.id}`,
  }).catch((error) => {
    // The certificate is already written and is the thing that matters; a
    // notification hiccup must not make issuing look like it failed.
    console.error("Could not notify student of new certificate", student.id, error);
  });

  return { issued: true, certificateId: certificate.id, created: true };
}

export type CertificateView = {
  id: string;
  kind: CertificateKind;
  title: string;
  level: string;
  award: Award;
  awardLabel: string;
  citation: string;
  serial: string;
  verifyCode: string;
  averageScore: number | null;
  passed: boolean;
  studentName: string;
  studentCode: string | null;
  branchName: string | null;
  tutorName: string | null;
  issuedAt: string;
  /** When the student started and finished this level. Null on old records. */
  courseStart: string | null;
  courseEnd: string | null;
  revoked: boolean;
  /** Live, not a snapshot — see the note at the top of this file. */
  provisional: boolean;
  outstanding: number;
};

/**
 * Shape a stored certificate for rendering, recomputing the provisional stamp
 * against what the student owes right now.
 *
 * Takes the LEDGER, not a precomputed outstanding figure — on purpose. A caller
 * that had to hand over a number could hand over the wrong one, which is
 * exactly how this gated on the student's lifetime balance (including a level
 * they had not even finished yet) instead of on this certificate's own level.
 * Computing `outstandingThroughLevel` in here, from `row.level`, makes that
 * mistake impossible to repeat: there is no longer a seam for a caller to
 * plug in the wrong aggregate.
 */
export function toCertificateView(
  row: {
    id: string;
    kind: string;
    level: string;
    award: string;
    serial: string;
    verifyCode: string;
    averageScore: number | null;
    passed: boolean;
    studentName: string;
    studentCode: string | null;
    branchName: string | null;
    tutorName: string | null;
    issuedAt: Date;
    courseStart?: Date | null;
    courseEnd?: Date | null;
    revokedAt: Date | null;
  },
  ledger: Ledger,
  /** Used only when the ledger has no charges at all (pre-backfill records). */
  fallbackOutstanding = 0,
): CertificateView {
  const kind: CertificateKind = row.kind === "achievement" ? "achievement" : "completion";
  const award = row.award as Award;
  const liveOutstanding = ledgerIsPopulated(ledger) ? outstandingThroughLevel(ledger, row.level) : fallbackOutstanding;

  return {
    id: row.id,
    kind,
    title: CERTIFICATE_TITLES[kind],
    level: row.level,
    award,
    awardLabel:
      kind === "achievement"
        ? award === "distinction"
          ? "Distinction"
          : award === "merit"
          ? "Merit"
          : "Pass"
        : "Participation",
    citation: citationFor(kind, row.level, award),
    serial: row.serial,
    verifyCode: row.verifyCode,
    averageScore: row.averageScore,
    passed: row.passed,
    studentName: row.studentName,
    studentCode: row.studentCode,
    branchName: row.branchName,
    tutorName: row.tutorName,
    issuedAt: row.issuedAt.toISOString(),
    courseStart: row.courseStart?.toISOString() ?? null,
    courseEnd: row.courseEnd?.toISOString() ?? null,
    revoked: row.revokedAt !== null,
    provisional: liveOutstanding > 0,
    outstanding: Math.max(0, liveOutstanding),
  };
}
