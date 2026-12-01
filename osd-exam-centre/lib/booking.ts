import { prisma } from "@/lib/prisma";
import { generateReferenceCode } from "@/lib/reference-code";
import { seatNumberForIndex } from "@/lib/seat-numbering";
import { sendEmail } from "@/lib/email";
import { bookingLink } from "@/lib/config";
import { invoiceNumberFor } from "@/lib/invoice";
import { sendJourneyStepSafely } from "@/lib/journey";
import { refundCardPayment, verifyCardPayment } from "@/lib/payments";
import { escapeHtml } from "@/lib/html";

export const MODULES = ["reading", "listening", "writing", "speaking"] as const;
export type ExamModule = (typeof MODULES)[number];

/** B1 public booking: Lesen / Hören / Schreiben / Sprechen at ₦50,000 each. */
export const B1_MODULE_DEFAULT_PRICE = 50_000;

/**
 * Every module value a booking can legally carry: "full", the two ÖSD parts
 * (written/oral — how sittings are actually priced now), and the legacy
 * four-skill split (older sittings still priced that way). The public
 * booking schema used to validate against MODULES alone, which rejected
 * "written"/"oral" outright and made every written/oral-priced sitting
 * un-bookable by individual module — see app/api/bookings/route.ts.
 */
export const BOOKABLE_MODULES = ["full", "written", "oral", ...MODULES] as const;

/**
 * Only B1 is offered module-by-module on this centre's public booking flow
 * (Lesen / Hören / Schreiben / Sprechen). A1/A2 are single-paper; higher
 * levels stay whole-exam (or Written/Oral) unless the office changes policy.
 * Shared by the admin sitting form and the public booking page so the two
 * cannot drift — an A2 sitting with leftover module prices must not show
 * "Individual modules" to candidates.
 */
export function levelHasIndividualModules(level: string): boolean {
  return level.trim().toUpperCase() === "B1";
}

/**
 * What the public book wizard lists under "Select B1 modules". Always the four
 * skills — never Written/Oral — even if a sitting still has leftover
 * written/oral prices in the database. Missing skill prices default to ₦50k.
 */
export function publicModulePrices(session: {
  level: string;
  feeWholeExam: number;
  modulePrices: { module: string; price: number }[];
}): { module: string; price: number }[] {
  if (!levelHasIndividualModules(session.level)) return [];
  const by = new Map(session.modulePrices.map((m) => [m.module, m.price]));
  const fallback =
    session.feeWholeExam > 0 ? Math.round(session.feeWholeExam / 4) : B1_MODULE_DEFAULT_PRICE;
  return MODULES.map((module) => ({
    module,
    price: by.get(module) ?? fallback,
  }));
}

/** The one ownership check every candidate-facing booking route needs. */
export async function resolveOwnedBooking(referenceCode: string, email: string) {
  const booking = await prisma.examBooking.findUnique({ where: { referenceCode } });
  if (!booking || booking.email !== email.trim().toLowerCase()) return null;
  return booking;
}

/** Shared between the booking and manual-add zod schemas so the two never quietly drift apart. */
export const MIN_AGE_YEARS = 5; // ÖSD's own Fit-level exams are aimed at children this young
export const MAX_AGE_YEARS = 100;

export function isPlausibleDateOfBirth(value: string): boolean {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  const ageYears = (Date.now() - date.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  return ageYears >= MIN_AGE_YEARS && ageYears <= MAX_AGE_YEARS;
}

/**
 * A candidate's ID document must not already be expired on the day they
 * book — the Easyway ÖSD Examination Operations Manual (§7, §12) treats a
 * valid identification document as a precondition for admission, and
 * catching an already-expired one at booking time is cheaper for everyone
 * than catching it at exam-day identity verification.
 */
export function isPlausibleIdExpiry(value: string): boolean {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date.getTime() > Date.now();
}

export type UpdateBookingDetailsInput = Partial<{
  fullName: string;
  phone: string;
  addressLine: string;
  city: string;
  country: string;
  dateOfBirth: string;
  placeOfBirth: string;
  countryOfBirth: string;
  nationality: string;
  gender: string;
  idType: string;
  idNumber: string;
  idExpiry: string;
  isRepeatAttempt: boolean;
  specialNeeds: string;
}>;

const DETAIL_TEXT_FIELDS = [
  "fullName", "phone", "addressLine", "city", "country", "dateOfBirth", "placeOfBirth", "countryOfBirth",
  "nationality", "gender", "idType", "idNumber", "idExpiry", "specialNeeds",
] as const;

/**
 * Turn an untrusted request body into a well-formed edit: only the known
 * fields, only strings (or a boolean for isRepeatAttempt), nothing else. A
 * client that sends `null` or a number for a text field is ignored for that
 * field, not allowed to crash the update.
 */
export function sanitizeDetailsInput(raw: unknown): UpdateBookingDetailsInput {
  const out: Record<string, string | boolean> = {};
  if (typeof raw !== "object" || raw === null) return out;
  const body = raw as Record<string, unknown>;
  for (const key of DETAIL_TEXT_FIELDS) {
    if (typeof body[key] === "string") out[key] = body[key] as string;
  }
  if (typeof body.isRepeatAttempt === "boolean") out.isRepeatAttempt = body.isRepeatAttempt;
  return out as UpdateBookingDetailsInput;
}

/**
 * A candidate correcting or completing their own details. Open until the office
 * has formally admitted them (Manual §13: "Errors must be corrected before
 * examination records are finalised"), then closed — an admitted candidate's
 * record is what the invigilators check against their ID, so a change from
 * that point needs the office involved, not a silent self-edit.
 *
 * Any change clears `infoConfirmedAt`: "I confirm my details are correct" was
 * about the old details, and admission must not ride on a confirmation of
 * something that no longer exists. Email is not editable here at all — it's
 * the lookup key a candidate needs to find their own booking again.
 */
export async function updateBookingDetails(
  bookingId: string,
  updates: UpdateBookingDetailsInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const booking = await prisma.examBooking.findUnique({ where: { id: bookingId }, select: { admittedAt: true, status: true } });
  if (!booking) return { ok: false, error: "Booking not found" };
  if (booking.admittedAt || booking.status === "cancelled" || booking.status === "no_show") {
    return { ok: false, error: "This booking can no longer be edited — use \"Need help?\" instead." };
  }
  if (updates.dateOfBirth !== undefined && !isPlausibleDateOfBirth(updates.dateOfBirth)) {
    return { ok: false, error: "Enter a valid date of birth." };
  }
  if (updates.idExpiry !== undefined && !isPlausibleIdExpiry(updates.idExpiry)) {
    return { ok: false, error: "Your ID document must not already be expired." };
  }

  await prisma.examBooking.update({
    where: { id: bookingId },
    data: {
      ...(updates.fullName !== undefined ? { fullName: updates.fullName.trim() } : {}),
      ...(updates.phone !== undefined ? { phone: updates.phone.trim() } : {}),
      ...(updates.addressLine !== undefined ? { addressLine: updates.addressLine.trim() } : {}),
      ...(updates.city !== undefined ? { city: updates.city.trim() } : {}),
      ...(updates.country !== undefined ? { country: updates.country.trim() } : {}),
      ...(updates.dateOfBirth !== undefined ? { dateOfBirth: new Date(updates.dateOfBirth) } : {}),
      ...(updates.placeOfBirth !== undefined ? { placeOfBirth: updates.placeOfBirth.trim() } : {}),
      ...(updates.countryOfBirth !== undefined ? { countryOfBirth: updates.countryOfBirth.trim() } : {}),
      ...(updates.nationality !== undefined ? { nationality: updates.nationality.trim() } : {}),
      ...(updates.gender !== undefined ? { gender: updates.gender.trim() || null } : {}),
      ...(updates.idType !== undefined ? { idType: updates.idType.trim() } : {}),
      ...(updates.idNumber !== undefined ? { idNumber: updates.idNumber.trim() } : {}),
      ...(updates.idExpiry !== undefined ? { idExpiry: new Date(updates.idExpiry) } : {}),
      ...(updates.isRepeatAttempt !== undefined ? { isRepeatAttempt: updates.isRepeatAttempt } : {}),
      ...(updates.specialNeeds !== undefined ? { specialNeeds: updates.specialNeeds.trim() || null } : {}),
      infoConfirmedAt: null,
    },
  });

  return { ok: true };
}

export type CreateBookingInput = {
  sessionId: string;
  fullName: string;
  email: string;
  phone: string;
  addressLine: string;
  city: string;
  country?: string;
  dateOfBirth: string; // ISO date
  placeOfBirth: string;
  countryOfBirth: string;
  nationality: string;
  gender?: string;
  idType: string;
  idNumber: string;
  idExpiry: string; // ISO date
  /** The second ID document candidates must also bring on exam day (Easyway accepts two). */
  secondaryIdType?: string;
  isRepeatAttempt?: boolean;
  specialNeeds?: string;
  modules: string[]; // ["full"] or a subset of MODULES
  /** Express result (≈1 week) — only honoured when the sitting has expressFee > 0. */
  express?: boolean;
  /** True the instant the candidate ticks the consent checkbox — see ExamBooking.consentAcceptedAt. */
  consentAccepted: boolean;
};

export type CreateBookingResult =
  | { ok: true; referenceCode: string; feeTotal: number }
  | { ok: false; error: string; code: "not_found" | "closed" | "invalid" | "duplicate" | "rate_limited" };

/**
 * A fresh, unused booking reference. Collision odds are astronomically low
 * (32^5 space) but the unique constraint means a retry is free insurance
 * rather than a 500 for the one candidate unlucky enough to hit it.
 */
export async function uniqueReferenceCode(year: number): Promise<string> {
  let referenceCode = generateReferenceCode(year);
  for (let attempt = 0; attempt < 3; attempt++) {
    const clash = await prisma.examBooking.findUnique({ where: { referenceCode } });
    if (!clash) break;
    referenceCode = generateReferenceCode(year);
  }
  return referenceCode;
}

/** More than this many bookings from one email in an hour is spam, not enthusiasm. */
const BOOKING_RATE_LIMIT = 3;
const BOOKING_RATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * Book a place. Deliberately does NOT assign a seat — seats are assigned
 * only once payment is verified (see confirmBooking below), matching "your
 * seat is automatically reserved" being the AFTER-PAYMENT message, not the
 * after-booking one. A booking with no seat yet still reserves nothing
 * physical, so overselling isn't a concern at this step the way it is for
 * confirmBooking's seat count.
 */
export async function createBooking(input: CreateBookingInput): Promise<CreateBookingResult> {
  if (!input.consentAccepted) {
    return { ok: false, error: "You must accept the rules and data-consent notice to book.", code: "invalid" };
  }

  const email = input.email.trim().toLowerCase();

  const session = await prisma.examSession.findUnique({
    where: { id: input.sessionId },
    include: { modulePrices: true },
  });
  if (!session || !session.published) {
    return { ok: false, error: "That sitting is not available.", code: "not_found" };
  }
  const now = new Date();
  if (now > session.registrationDeadline || session.startDate <= now) {
    return { ok: false, error: "Registration for this sitting has closed.", code: "closed" };
  }

  // Same person, same sitting, twice — a double-click or a genuine repeat
  // attempt, either way one booking is enough. "closed" excludes bookings
  // the candidate has already walked away from.
  const existing = await prisma.examBooking.findFirst({
    where: { sessionId: session.id, email, status: { not: "cancelled" } },
    select: { referenceCode: true },
  });
  if (existing) {
    return {
      ok: false,
      error: `You already have a booking for this sitting (reference ${existing.referenceCode}) — check its status instead of booking again.`,
      code: "duplicate",
    };
  }

  const recentCount = await prisma.examBooking.count({
    where: { email, createdAt: { gte: new Date(now.getTime() - BOOKING_RATE_WINDOW_MS) } },
  });
  if (recentCount >= BOOKING_RATE_LIMIT) {
    return { ok: false, error: "Too many booking attempts from this email recently — please contact the office directly.", code: "rate_limited" };
  }

  const modules = input.modules.length ? input.modules : ["full"];
  const examFee = computeFee(session, modules);
  if (examFee === null) {
    return { ok: false, error: "Could not price that selection of modules.", code: "invalid" };
  }

  const express = Boolean(input.express);
  if (express && session.expressFee <= 0) {
    return { ok: false, error: "This sitting doesn't offer the express result.", code: "invalid" };
  }
  const expressFee = express ? session.expressFee : 0;
  const feeTotal = examFee + expressFee;

  const referenceCode = await uniqueReferenceCode(session.startDate.getFullYear());

  const booking = await prisma.examBooking.create({
    data: {
      referenceCode,
      invoiceNumber: invoiceNumberFor(referenceCode),
      sessionId: session.id,
      fullName: input.fullName.trim(),
      email,
      phone: input.phone.trim(),
      addressLine: input.addressLine.trim(),
      city: input.city.trim(),
      country: input.country?.trim() || "Nigeria",
      dateOfBirth: new Date(input.dateOfBirth),
      placeOfBirth: input.placeOfBirth.trim(),
      countryOfBirth: input.countryOfBirth.trim(),
      nationality: input.nationality.trim(),
      gender: input.gender?.trim() || null,
      idType: input.idType.trim(),
      idNumber: input.idNumber.trim(),
      idExpiry: new Date(input.idExpiry),
      secondaryIdType: input.secondaryIdType?.trim() || null,
      isRepeatAttempt: input.isRepeatAttempt ?? false,
      specialNeeds: input.specialNeeds?.trim() || null,
      modules,
      express,
      expressFee,
      feeTotal,
      consentAcceptedAt: new Date(),
    },
  });

  // Document A, with the invoice attached — same email whichever way the booking arrived.
  await sendJourneyStepSafely(booking.id, "booking_received");

  return { ok: true, referenceCode: booking.referenceCode, feeTotal };
}

export type CreateManualBookingInput = Omit<CreateBookingInput, "consentAccepted">;

/**
 * The office books on a candidate's behalf — a phone call, a walk-in, or a
 * cash payment taken in person. Skips the public rules: no published/
 * deadline check (an admin exercising judgment overrides those), no
 * consent timestamp (there was no online form to consent through — the
 * office is vouching for the data instead), and marks it paid + seated
 * immediately since the office is also confirming payment was received.
 */
export async function createManualBooking(
  input: CreateManualBookingInput,
  adminId: string,
): Promise<CreateBookingResult> {
  const email = input.email.trim().toLowerCase();
  const session = await prisma.examSession.findUnique({
    where: { id: input.sessionId },
    include: { modulePrices: true },
  });
  if (!session) return { ok: false, error: "That sitting does not exist.", code: "not_found" };

  const existing = await prisma.examBooking.findFirst({
    where: { sessionId: session.id, email, status: { not: "cancelled" } },
    select: { referenceCode: true },
  });
  if (existing) {
    return { ok: false, error: `This candidate already has a booking for this sitting (${existing.referenceCode}).`, code: "duplicate" };
  }

  const modules = input.modules.length ? input.modules : ["full"];
  const feeTotal = computeFee(session, modules);
  if (feeTotal === null) return { ok: false, error: "Could not price that selection of modules.", code: "invalid" };

  const referenceCode = await uniqueReferenceCode(session.startDate.getFullYear());

  const booking = await prisma.examBooking.create({
    data: {
      referenceCode,
      invoiceNumber: invoiceNumberFor(referenceCode),
      sessionId: session.id,
      fullName: input.fullName.trim(),
      email,
      phone: input.phone.trim(),
      addressLine: input.addressLine.trim(),
      city: input.city.trim(),
      country: input.country?.trim() || "Nigeria",
      dateOfBirth: new Date(input.dateOfBirth),
      placeOfBirth: input.placeOfBirth.trim(),
      countryOfBirth: input.countryOfBirth.trim(),
      nationality: input.nationality.trim(),
      gender: input.gender?.trim() || null,
      idType: input.idType.trim(),
      idNumber: input.idNumber.trim(),
      idExpiry: new Date(input.idExpiry),
      secondaryIdType: input.secondaryIdType?.trim() || null,
      isRepeatAttempt: input.isRepeatAttempt ?? false,
      specialNeeds: input.specialNeeds?.trim() || null,
      modules,
      feeTotal,
      addedByOffice: true,
    },
  });

  // Reuses the exact same seat-assignment transaction the public flow does
  // — an office-entered booking is not exempt from the capacity check.
  const confirmed = await confirmBookingPayment(booking.id, adminId, { paymentMethod: "office" });
  if (!confirmed.ok) {
    return { ok: false, error: `Booking created (${referenceCode}) but could not be seated: ${confirmed.error}`, code: "invalid" };
  }

  return { ok: true, referenceCode, feeTotal };
}

export function computeFee(
  session: { feeWholeExam: number; level?: string; modulePrices: { module: string; price: number }[] },
  modules: string[],
): number | null {
  if (modules.length === 1 && modules[0] === "full") return session.feeWholeExam;
  const priceByModule = new Map(session.modulePrices.map((m) => [m.module, m.price]));
  const b1 = session.level ? levelHasIndividualModules(session.level) : false;
  const b1Fallback =
    b1 && session.feeWholeExam > 0 ? Math.round(session.feeWholeExam / 4) : b1 ? B1_MODULE_DEFAULT_PRICE : null;
  let total = 0;
  for (const m of modules) {
    let price = priceByModule.get(m);
    if (price === undefined && b1Fallback !== null && (MODULES as readonly string[]).includes(m)) {
      price = b1Fallback;
    }
    if (price === undefined) return null;
    total += price;
  }
  return total;
}

/**
 * An admin confirms payment landed. This is the ONE place a seat number is
 * assigned — inside a transaction that re-reads the taken count, so two
 * transfers verified in the same second cannot land on the same seat.
 */
export type ConfirmPaymentResult =
  | { ok: true; seatNumber: number; alreadyConfirmed: boolean }
  | { ok: false; error: string; code: "not_found" | "full" | "amount_mismatch" };

export async function confirmBookingPayment(
  bookingId: string,
  verifiedBy: string,
  opts?: { paymentMethod?: string; reference?: string; expectedAmount?: number; paidOn?: Date },
): Promise<ConfirmPaymentResult> {
  const result = await settlePayment(bookingId, verifiedBy, opts);
  // Document B + the paid receipt, AFTER the transaction has committed: an email
  // (and a PDF render) must not sit inside a database transaction, and a
  // failure there must not roll back a payment that really happened.
  if (result.ok && !result.alreadyConfirmed) await sendJourneyStepSafely(bookingId, "payment_confirmed");
  return result;
}

async function settlePayment(
  bookingId: string,
  verifiedBy: string,
  opts?: { paymentMethod?: string; reference?: string; expectedAmount?: number; paidOn?: Date },
): Promise<ConfirmPaymentResult> {
  return prisma.$transaction(async (tx) => {
    const booking = await tx.examBooking.findUnique({ where: { id: bookingId } });
    if (!booking) return { ok: false, error: "Booking not found", code: "not_found" };
    if (booking.seatNumber !== null) {
      return { ok: true, seatNumber: booking.seatNumber, alreadyConfirmed: true };
    }

    // The amount that actually arrived — Flutterwave's own verified figure on
    // the card path, or what the office read off the Moniepoint statement on
    // the bank-transfer path — checked against what this booking owes before
    // anything is marked paid.
    if (opts?.expectedAmount !== undefined && opts.expectedAmount < booking.feeTotal) {
      return {
        ok: false,
        error: `Amount paid (₦${opts.expectedAmount.toLocaleString()}) is less than the ₦${booking.feeTotal.toLocaleString()} fee due.`,
        code: "amount_mismatch",
      };
    }

    const session = await tx.examSession.findUnique({ where: { id: booking.sessionId } });
    const taken = await tx.examBooking.count({
      where: { sessionId: booking.sessionId, seatNumber: { not: null } },
    });
    if (session && taken >= session.capacity) {
      return {
        ok: false,
        error: `This sitting is full (${session.capacity} seats) — do not confirm this payment without arranging a different sitting.`,
        code: "full",
      };
    }
    const seatNumber = seatNumberForIndex(taken);

    await tx.examBooking.update({
      where: { id: bookingId },
      data: {
        paymentStatus: "paid",
        status: "confirmed",
        seatNumber,
        verifiedBy,
        verifiedAt: new Date(),
        // The payment-confirmation block on the receipt. With no explicit
        // amount the fee is what was paid (card path passes the real figure).
        amountReceived: opts?.expectedAmount ?? booking.feeTotal,
        paidOn: opts?.paidOn ?? new Date(),
        ...(opts?.paymentMethod ? { paymentMethod: opts.paymentMethod } : {}),
        ...(opts?.reference ? { transferReference: opts.reference } : {}),
      },
    });

    return { ok: true, seatNumber, alreadyConfirmed: false };
  });
}

/**
 * The card-payment settlement path: verify with Flutterwave, then run the
 * exact same confirmation as the admin's manual bank-transfer verify.
 * Called from both the browser's redirect back and the webhook — safe to
 * call twice for the same transaction, since confirmBookingPayment is
 * idempotent on seatNumber.
 *
 * The one path that does more than that: if confirmation fails because the
 * sitting filled up, the candidate's card has still been charged — a real
 * charge for a seat that no longer exists. Rather than leave that silently
 * unresolved, this immediately requests a Flutterwave refund and marks the
 * booking so it can't be missed on the admin dashboard.
 */
export async function settleCardPayment(
  transactionId: string,
): Promise<{ ok: true; bookingId: string; seatNumber: number } | { ok: false; error: string }> {
  const verified = await verifyCardPayment(transactionId);
  if (!verified.ok) return verified;

  const result = await confirmBookingPayment(verified.bookingId, "flutterwave", {
    paymentMethod: "card",
    reference: transactionId,
    expectedAmount: verified.amount,
  });
  if (result.ok) return { ok: true, bookingId: verified.bookingId, seatNumber: result.seatNumber };

  if (result.code === "full") {
    await refundFilledSittingCharge(verified.bookingId, transactionId, verified.amount);
  }
  return result;
}

async function refundFilledSittingCharge(bookingId: string, transactionId: string, amount: number): Promise<void> {
  const refund = await refundCardPayment(transactionId, amount);
  const booking = await prisma.examBooking.update({
    where: { id: bookingId },
    data: {
      paymentMethod: "card",
      paymentStatus: refund.ok ? "refund_pending" : "refund_failed",
      transferReference: transactionId,
      ...(refund.ok ? { refundRequestedAt: new Date() } : {}),
      transferRejectedReason: refund.ok
        ? "This sitting filled up before your payment could be confirmed. A refund has been requested — it can take a few business days to reflect."
        : `This sitting filled up before your payment could be confirmed. Automatic refund failed (${refund.error}) — the office has been notified to refund you manually.`,
    },
  });

  await sendEmail({
    to: booking.email,
    subject: "Your seat could not be reserved — refund in progress",
    html: `
      <p>Hello ${escapeHtml(booking.fullName)},</p>
      <p>Your card was charged ₦${amount.toLocaleString()} for booking ${booking.referenceCode}, but the sitting filled up
         in the moments before your payment was confirmed — we're sorry for that.</p>
      <p>${refund.ok
        ? "A refund has been requested automatically and should reflect on your card within a few business days."
        : "We could not process the refund automatically — our office has been notified and will refund you directly."}</p>
      <p>Use "Need help?" from <a href="${bookingLink(booking.referenceCode, booking.email)}">your booking page</a> if you
         don't see it resolved within a week.</p>
    `,
  });

  if (!refund.ok) {
    console.error(`AUTOMATIC REFUND FAILED for booking ${bookingId}, transaction ${transactionId}: ${refund.error}. Manual refund required.`);
  }
}

export async function rejectBookingPayment(bookingId: string, reason: string): Promise<void> {
  const booking = await prisma.examBooking.update({
    where: { id: bookingId },
    data: { paymentStatus: "unpaid", paymentMethod: null, transferRejectedReason: reason },
  });
  await sendEmail({
    to: booking.email,
    subject: "We couldn't confirm your payment",
    html: `<p>Hello ${escapeHtml(booking.fullName)},</p><p>We could not confirm your bank transfer: ${escapeHtml(reason)}</p><p>Your booking is still held — please try again from your booking page.</p>`,
  });
}

/**
 * An admin cancels a booking — a no-show, a duplicate, a mistake. Marks the
 * row rather than deleting it, so the reference code stays a dead end
 * (never reused) and the sitting's history stays intact.
 *
 * Known limitation, deliberately not solved here: this does NOT reclaim the
 * seat number for reassignment. Seats are assigned by COUNTING already-
 * confirmed bookings (see confirmBookingPayment/seatNumberForIndex), not by
 * tracking which physical numbers are free — so cancelling seat 23 leaves
 * seat 23 vacant rather than making it available to the next candidate.
 * Fine for the volumes this runs at (a handful of cancellations per
 * sitting); revisit with a real seat-slot table if that stops being true.
 */
/**
 * An admin cancels a booking that had already been paid by card — a genuine
 * cancellation request, a duplicate, or a mistake. Distinct from the
 * automatic refund in settleCardPayment(), which only fires for one
 * specific case (a sitting filling up mid-payment); this is the general
 * "an admin decided to cancel a paid booking" path. Bank-transfer refunds
 * are never automated here — that money never touched this app's payment
 * processor, so there is nothing for it to refund through an API.
 */
export async function cancelBooking(bookingId: string, reason: string): Promise<{ refundAttempted: boolean; refundOk: boolean }> {
  const before = await prisma.examBooking.findUnique({ where: { id: bookingId } });
  if (!before) return { refundAttempted: false, refundOk: false };

  const shouldRefund = Boolean(before.paymentStatus === "paid" && before.paymentMethod === "card" && before.transferReference);
  let refundOk = false;

  if (shouldRefund) {
    const refund = await refundCardPayment(before.transferReference!, before.feeTotal);
    refundOk = refund.ok;
  }

  const booking = await prisma.examBooking.update({
    where: { id: bookingId },
    data: {
      status: "cancelled",
      ...(shouldRefund ? { paymentStatus: refundOk ? "refund_pending" : "refund_failed", ...(refundOk ? { refundRequestedAt: new Date() } : {}) } : {}),
    },
  });

  await sendEmail({
    to: booking.email,
    subject: `Booking cancelled — ${booking.referenceCode}`,
    html: `
      <p>Hello ${escapeHtml(booking.fullName)},</p>
      <p>Your booking ${booking.referenceCode} has been cancelled: ${escapeHtml(reason)}</p>
      ${shouldRefund
        ? refundOk
          ? `<p>Your ₦${booking.feeTotal.toLocaleString()} card payment has been refunded — it can take a few business days to reflect.</p>`
          : `<p>Your ₦${booking.feeTotal.toLocaleString()} card payment could not be refunded automatically — the office has been notified and will refund you directly.</p>`
        : ""}
      <p>If this is unexpected, use "Need help?" from <a href="${bookingLink(booking.referenceCode, booking.email)}">your booking page</a>.</p>
    `,
  });

  if (shouldRefund && !refundOk) {
    console.error(`AUTOMATIC REFUND FAILED on admin cancellation for booking ${bookingId}. Manual refund required.`);
  }

  return { refundAttempted: shouldRefund, refundOk };
}

/** Exam day: mark a seated candidate as not having shown up. */
export async function markNoShow(bookingId: string): Promise<void> {
  await prisma.examBooking.update({ where: { id: bookingId }, data: { status: "no_show" } });
}

export async function reviewBookingDocuments(
  bookingId: string,
  decision: "approved" | "rejected",
  reason?: string | null,
): Promise<void> {
  const booking = await prisma.examBooking.update({
    where: { id: bookingId },
    data: {
      documentStatus: decision,
      documentRejectedReason: decision === "rejected" ? reason ?? "Please re-upload a clearer copy." : null,
    },
  });
  if (decision !== "rejected") return;
  await sendEmail({
    to: booking.email,
    subject: "Please re-upload a document",
    html: `<p>Hello ${escapeHtml(booking.fullName)},</p><p>We couldn't accept one of your documents: ${escapeHtml(reason ?? "please re-upload a clearer copy.")}</p><p>Go back to your booking to try again.</p>`,
  });
}

/** Permanently remove a cancelled/no-show booking — test rows and junk only. */
export async function deleteBooking(bookingId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = await prisma.examBooking.findUnique({ where: { id: bookingId }, select: { status: true } });
  if (!row) return { ok: false, error: "Booking not found" };
  if (row.status !== "cancelled" && row.status !== "no_show") {
    return { ok: false, error: "Only cancelled or no-show bookings can be deleted. Cancel it first." };
  }
  await prisma.examBooking.delete({ where: { id: bookingId } });
  return { ok: true };
}

