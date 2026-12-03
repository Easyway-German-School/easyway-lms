import { prisma } from "@/lib/prisma";
import { classifyPaymentTransaction, isReceivedPayment, RECEIVED_PAYMENT_STATUSES } from "@/lib/payment";
import { promoteIfNextLevelPayment } from "@/lib/promotion";
import { reconcileTravelPackageStudent } from "@/lib/travel-package";
import { safeJson } from "@/lib/safe-json";
import { currentTenantId, maybeUnscoped, setTenantScope } from "@/lib/tenant/context";
import { revealTutorAfterPayment } from "@/lib/tutor-reveal";
import { guardedFetch } from "@/lib/guarded-fetch";
import { notifyEnrolmentLetterIfSettled } from "@/lib/enrolment-letter-trigger";
import { sendPaymentReceiptEmail } from "@/lib/payment-receipt-email";
import { ensureRetakeChargeForLevel } from "@/lib/tuition-charges";
import { retakePrice } from "@/lib/retake-fee";

function getPaymentDescription(paymentType: string, pathwayName: string) {
  if (paymentType === "registration") {
    return `Registration fee for ${pathwayName}`;
  }

  if (paymentType === "deposit") {
    return `Deposit payment for ${pathwayName}`;
  }

  return `Full payment for ${pathwayName}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function resolveStudentId(metadata: any, fallbackStudentId?: string): Promise<string | null> {
  const studentIdValue = String(metadata.studentId || "");
  if (studentIdValue) {
    const student = await prisma.student.findUnique({ where: { id: studentIdValue } });
    if (student) return student.id;
  }

  const userIdValue = String(metadata.userId || "");
  if (userIdValue) {
    const student = await prisma.student.findUnique({ where: { userId: userIdValue } });
    if (student) return student.id;
  }

  // Neither the stamped studentId nor userId resolves — typically an older
  // transaction whose student record was archived on reenrolment (see
  // scripts/check-payment-gate-drift.mjs' sibling note on reenrolment
  // archiving), or metadata from before `userId` was added to checkout. A
  // caller that already knows exactly which student this payment is for
  // (Mission Control's "record a Paystack payment Paystack confirms but we
  // never recorded" repair, run against one named student, never a stranger)
  // may pass it here as the last resort — never used when resolving from the
  // webhook or the student's own browser, where nothing already knows.
  if (fallbackStudentId) {
    const student = await prisma.student.findUnique({ where: { id: fallbackStudentId } });
    if (student) return student.id;
  }

  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function persistPaystackTransaction(data: any, fallbackStudentId?: string): Promise<void> {
  const metadata = data.metadata || {};
  const studentId = await resolveStudentId(metadata, fallbackStudentId);
  const reference = String(data.reference || "");
  const paymentStage = String(metadata.paymentStage || metadata.paymentType || "full");
  const paymentType =
    paymentStage === "registration"
      ? "registration"
      : paymentStage === "full"
      ? "full"
      : "deposit";
  const pathwayId = String(metadata.pathwayId || "");
  const pathwayName = String(metadata.pathwayName || "program");
  const paymentAmount = Math.round(Number(data.amount || 0) / 100);
  const currency = String(data.currency || "NGN");
  const depositPercent = Math.round(Number(metadata.depositPercent || 100));
  const tuitionFeeValue = Math.max(0, Math.round(Number(metadata.tuitionFee || 0)));
  const derivedTotal = Math.round(Number(metadata.totalAmount || paymentAmount));
  const totalAmount = tuitionFeeValue > 0 ? Math.max(tuitionFeeValue, derivedTotal) : derivedTotal;
  const forNextLevel = String(metadata.forNextLevel || "") === "true";
  const forPriorBalance = String(metadata.forPriorBalance || "") === "true";
  const forRetake = String(metadata.forRetake || "") === "true";
  const paymentLevel = String(metadata.level || metadata.targetLevel || "").trim().toUpperCase();
  // When Paystack is asked long after the fact — Mission Control backfilling
  // a transaction the webhook missed, sometimes months old — the Payment row
  // must carry the date the money actually moved, not the date this function
  // happened to run. Every place that infers which level an unstamped
  // payment belongs to from its timing (sumPaidTowardLevel's fallback, the
  // ledger's chronological ordering) silently misattributes a payment
  // recorded "today" for money that arrived long before the student's
  // current level even existed. Falls back to `undefined` (Prisma's own
  // `now()` default) when Paystack's response has no usable date.
  const paidAtRaw = data.paid_at || data.paidAt || data.transaction_date;
  const paidAt = paidAtRaw ? new Date(paidAtRaw) : null;
  const occurredAt = paidAt && !Number.isNaN(paidAt.getTime()) ? paidAt : undefined;
  const paymentClassification = classifyPaymentTransaction({
    // A next-level checkout's amount can exceed the new level's fee because it
    // ALSO clears an old balance (see the breakdown in /api/paystack/initialize).
    // Classifying off the combined figure would mislabel a 60% deposit as a
    // full settlement, so for that path the metadata stage is authoritative.
    paymentAmount: forNextLevel ? Math.min(paymentAmount, tuitionFeeValue || paymentAmount) : paymentAmount,
    totalAmount,
    tuitionFee: tuitionFeeValue,
    depositPercent,
    paymentStage,
    paymentType,
  });
  const effectivePaymentType = paymentClassification.paymentType;
  // A 60% deposit is real money that has cleared, but the account is not
  // settled — it lands as `partial` so the ledger stays honest about the
  // outstanding balance. `isReceivedPayment` counts `partial` everywhere a
  // paid total is summed, so access / certificates / finance are unaffected.
  const settledStatus = effectivePaymentType === "deposit" ? "partial" : "completed";

  if (!studentId || !reference || paymentAmount <= 0) {
    console.error("Paystack persist skipped: invalid metadata", { studentId, reference, paymentAmount, metadata });
    return;
  }

  // This can run with no tenant in context — the Paystack webhook is
  // `withUnscoped`, and the verify route answers unauthenticated callers. The
  // payment reference identifies the school, so pin the scope to it before any
  // write: without it the Invoice / Payment rows land with `tenantId = NULL`
  // and vanish from every tenant-scoped read. A no-op when the caller already
  // carries this tenant's scope.
  const owner = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      tenantId: true,
      level: true,
      levelCompletedFor: true,
      levelCompletedAt: true,
    },
  });
  if (owner?.tenantId) setTenantScope(owner.tenantId);

  let tuitionChargeId: string | null = null;
  let paymentDescription = getPaymentDescription(effectivePaymentType, pathwayName);
  if (forRetake) {
    const baseTuitionFee = Math.max(0, Math.round(Number(metadata.baseTuitionFee || 0)));
    const expectedRetake = retakePrice(baseTuitionFee);
    if (
      !paymentLevel ||
      !baseTuitionFee ||
      forNextLevel ||
      forPriorBalance ||
      paymentStage !== "full" ||
      owner?.level !== paymentLevel ||
      owner.levelCompletedFor !== paymentLevel ||
      !owner.levelCompletedAt ||
      tuitionFeeValue !== expectedRetake.fee ||
      paymentAmount !== expectedRetake.fee
    ) {
      console.error("Paystack retake payment rejected: amount did not match the quoted discount", {
        studentId,
        reference,
        paymentAmount,
        paymentLevel,
      });
      return;
    }

    const retakeCharge = await ensureRetakeChargeForLevel({
      studentId,
      level: paymentLevel,
      amount: expectedRetake.fee,
      requestKey: reference,
      note: `30% retake discount on ₦${baseTuitionFee.toLocaleString("en-NG")} tuition`,
      now: occurredAt,
    });
    if (!retakeCharge) {
      throw new Error(`Could not create the retake charge for Paystack reference ${reference}`);
    }
    tuitionChargeId = retakeCharge.chargeId;
    paymentDescription = `${paymentLevel} retake tuition — 30% discount`;
  } else {
    tuitionChargeId = String(metadata.tuitionChargeId || "").trim() || null;
  }

  const existingPayment = await prisma.payment.findFirst({
    where: { OR: [{ paystackReference: reference }, { stripeSessionId: reference }] },
    include: { invoice: true },
  });

  if (existingPayment) {
    // Money already recorded (full, or a deposit that landed as `partial`).
    if (isReceivedPayment(existingPayment.status)) {
      await revealTutorAfterPayment(studentId).catch(() => null);
      await notifyEnrolmentLetterIfSettled(studentId);
      return;
    }

    await prisma.payment.update({
      where: { id: existingPayment.id },
      data: {
        status: settledStatus,
        amount: paymentAmount,
        currency,
        method: "paystack",
        description: paymentDescription,
        ...(paymentLevel && effectivePaymentType !== "registration" ? { level: paymentLevel } : {}),
        ...(tuitionChargeId ? { tuitionChargeId } : {}),
        paystackReference: reference,
        paymentIntentId: reference,
      },
    });

    if (existingPayment.invoiceId) {
      await prisma.invoice.update({
        where: { id: existingPayment.invoiceId },
        data: { status: paymentClassification.invoiceStatus },
      }).catch(() => null);
    }

    await promoteIfNextLevelPayment(studentId, metadata).catch((error) => {
      console.error("Paystack verify: next-level promotion failed", { studentId, reference, error });
    });
    await revealTutorAfterPayment(studentId).catch(() => null);
    await notifyEnrolmentLetterIfSettled(studentId);

    return;
  }

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { user: true },
  });

  if (!student) {
    return;
  }

  /**
   * A student may now make more than one part-payment toward the same level's
   * tuition (a 60% deposit today, another 20% next month). Every such payment
   * used to open its OWN invoice, leaving the student with two `partial`
   * invoices for one balance and the fee-reminder job chasing both. So a
   * top-up attaches to the invoice already open for this student instead.
   *
   * A next-level payment is explicitly excluded — that IS a new balance and
   * deserves its own invoice (see the note on `alreadyPaid` in the checkout
   * route about why a fresh level starts its own ledger).
   */
  let recordedPayment;
  if (forRetake) {
    try {
      recordedPayment = await prisma.$transaction(async (tx) => {
        const invoice = await tx.invoice.create({
          data: {
            studentId,
            totalAmount: Math.max(totalAmount || paymentAmount, paymentAmount),
            currency,
            status: paymentClassification.invoiceStatus,
            dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            lineItems: { pathwayId, pathwayName, paymentType: effectivePaymentType, depositPercent, forRetake },
          },
        });
        const payment = await tx.payment.create({
          data: {
            studentId,
            invoiceId: invoice.id,
            amount: paymentAmount,
            currency,
            status: settledStatus,
            method: "paystack",
            description: paymentDescription,
            ...(paymentLevel && effectivePaymentType !== "registration" ? { level: paymentLevel } : {}),
            ...(tuitionChargeId ? { tuitionChargeId } : {}),
            ...(occurredAt ? { createdAt: occurredAt } : {}),
            stripeSessionId: reference,
            paystackReference: reference,
            paymentIntentId: reference,
          },
        });
        await tx.student.updateMany({
          where: { id: studentId, level: paymentLevel, levelCompletedFor: paymentLevel },
          data: { levelCompletedFor: null, levelCompletedAt: null },
        });
        return payment;
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
        const racedPayment = await prisma.payment.findFirst({
          where: { OR: [{ paystackReference: reference }, { stripeSessionId: reference }] },
        });
        if (racedPayment) return;
      }
      throw error;
    }
  } else {
    try {
      recordedPayment = await prisma.$transaction(async (tx) => {
        const openInvoice = forNextLevel || forPriorBalance
          ? null
          : await tx.invoice.findFirst({
              where: { studentId, status: "partial" },
              orderBy: { createdAt: "asc" },
            });

        let invoiceId: string;
        if (openInvoice) {
          const priorPaid = await tx.payment.aggregate({
            where: { invoiceId: openInvoice.id, status: { in: [...RECEIVED_PAYMENT_STATUSES] } },
            _sum: { amount: true },
          });
          const runningPaid = (priorPaid._sum.amount ?? 0) + paymentAmount;
          await tx.invoice.update({
            where: { id: openInvoice.id },
            data: { status: runningPaid >= openInvoice.totalAmount ? "paid" : "partial" },
          });
          invoiceId = openInvoice.id;
        } else {
          const invoice = await tx.invoice.create({
            data: {
              studentId,
              totalAmount: Math.max(totalAmount || paymentAmount, paymentAmount),
              currency,
              status: paymentClassification.invoiceStatus,
              dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
              lineItems: { pathwayId, pathwayName, paymentType: effectivePaymentType, depositPercent, forRetake },
            },
          });
          invoiceId = invoice.id;
        }

        const payment = await tx.payment.create({
          data: {
            studentId,
            invoiceId,
            amount: paymentAmount,
            currency,
            status: settledStatus,
            method: "paystack",
            description: paymentDescription,
            ...(paymentLevel && effectivePaymentType !== "registration" ? { level: paymentLevel } : {}),
            ...(tuitionChargeId ? { tuitionChargeId } : {}),
            ...(occurredAt ? { createdAt: occurredAt } : {}),
            stripeSessionId: reference,
            paystackReference: reference,
            paymentIntentId: reference,
          },
        });
        return payment;
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
        const racedPayment = await prisma.payment.findFirst({
          where: { OR: [{ paystackReference: reference }, { stripeSessionId: reference }] },
        });
        if (racedPayment) return;
      }
      throw error;
    }
  }

  await enrollIfPathwayExists({ studentId, pathwayId, reference });

  // Travel Package is a flat ₦980,000, not the per-level fee. If this student
  // is on that pathway (a balance top-up through the gateway), keep the ledger
  // in step with the payment just recorded. No-op for everyone else.
  await reconcileTravelPackageStudent({ studentId, setPathway: false }).catch((error) => {
    console.error("Paystack verify: Travel Package reconcile failed", { studentId, reference, error });
  });

  await promoteIfNextLevelPayment(studentId, metadata).catch((error) => {
    console.error("Paystack verify: next-level promotion failed", { studentId, reference, error });
  });
  await revealTutorAfterPayment(studentId).catch(() => null);
  // Same receipt email the webhook sends; keyed on the payment id, so whichever
  // of the two records the charge first sends it and the other does nothing.
  await sendPaymentReceiptEmail(recordedPayment.id);
  await notifyEnrolmentLetterIfSettled(studentId);
}

/**
 * Enrol the student on the pathway they paid for — if that pathway is real.
 *
 * Deliberately last, deliberately guarded, and deliberately unable to throw.
 * The money and the invoice are what the school and the student actually need
 * recorded; an enrolment row is a convenience. This used to be an unguarded
 * `upsert`, so a metadata pathway id with no matching row raised a foreign-key
 * error AFTER the payment had been written, the caller's catch turned it into
 * "Unable to verify payment", and a student who had just been charged was told
 * their payment failed.
 *
 * Note that portal access does not depend on this: `deriveStudentAccess` reads
 * completed payments, not enrolments.
 */
export async function enrollIfPathwayExists({
  studentId,
  pathwayId,
  reference,
}: {
  studentId: string;
  pathwayId: string;
  reference: string;
}): Promise<void> {
  if (!pathwayId) return;

  try {
    const pathway = await prisma.pathway.findUnique({ where: { id: pathwayId }, select: { id: true } });
    if (!pathway) {
      console.warn("Paystack: skipping enrolment, no such pathway", { pathwayId, reference });
      return;
    }

    await prisma.enrollment.upsert({
      where: { studentId_pathwayId: { studentId, pathwayId } },
      update: { status: "active", stripeSessionId: reference },
      create: { studentId, pathwayId, status: "active", stripeSessionId: reference },
    });
  } catch (error) {
    console.error("Paystack: enrolment failed, payment is still recorded", { pathwayId, reference, error });
  }
}

/**
 * Record a registration fee that was paid on the WordPress marketing site
 * BEFORE the student had an LMS account.
 *
 * The normal Paystack path (`persistPaystackTransaction`) resolves the student
 * from the charge metadata — but a WordPress pre-signup charge has no LMS
 * `studentId` in it, because the student did not exist yet. The signup route
 * calls this instead, once it has just created the account, passing the
 * `studentId` directly.
 *
 * Deduped on `stripeSessionId` and best-effort: the caller has already created
 * the account and treats a failure here as a reconciliation note, so this must
 * not throw in a way that matters. It mirrors the `registration` branch of
 * `persistPaystackTransaction` — one paid Invoice, one completed Payment — so
 * `deriveStudentAccess().registrationPaid` reads true and the portal does not
 * ask for the fee again. Tuition access still opens only at the deposit.
 */
export async function recordRegistrationFeeFromRef({
  studentId,
  reference,
  amountNaira,
  currency = "NGN",
  pathwayName = "program",
}: {
  studentId: string;
  reference: string;
  amountNaira: number;
  currency?: string;
  pathwayName?: string;
}): Promise<void> {
  const amount = Math.max(0, Math.round(Number(amountNaira) || 0));
  if (!studentId || !reference || amount <= 0) return;

  const existing = await prisma.payment.findFirst({ where: { stripeSessionId: reference } });
  if (existing) return;

  // The webhook / verify path can run with no tenant in context; this runs
  // right after the signup route created the student, so scope is already set —
  // but pin it to the student's tenant anyway so a stray Invoice / Payment
  // never lands with tenantId = NULL and vanishes from every scoped read.
  const owner = await prisma.student.findUnique({
    where: { id: studentId },
    select: { tenantId: true },
  });
  if (owner?.tenantId) setTenantScope(owner.tenantId);

  const invoice = await prisma.invoice.create({
    data: {
      studentId,
      totalAmount: amount,
      currency,
      status: "paid",
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      lineItems: {
        paymentType: "registration",
        pathwayName,
        source: "wordpress-signup-ref",
      },
    },
  });

  await prisma.payment.create({
    data: {
      studentId,
      invoiceId: invoice.id,
      amount,
      currency,
      status: "completed",
      method: "paystack",
      description: `Registration fee for ${pathwayName}`,
      stripeSessionId: reference,
      paymentIntentId: reference,
    },
  });
}

export type PaystackVerifyResult = {
  /** We reached Paystack and it answered. Says nothing about the transaction. */
  success: boolean;
  status?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: any;
  error?: string;
  /**
   * Paystack confirmed the charge but we could not write it down. The student's
   * money is gone and the office has to reconcile by hand, so this is kept
   * separate from a verification failure rather than collapsed into one
   * "something went wrong" — they need completely different responses.
   */
  persistFailed?: boolean;
};

/**
 * Verifies a Paystack transaction by reference and (on success) persists the
 * invoice / payment / enrollment. Safe to call directly from a route handler OR
 * a server component — no HTTP round-trip, so no relative-URL or self-fetch issues.
 */
export async function verifyPaystackTransaction(reference: string, fallbackStudentId?: string): Promise<PaystackVerifyResult> {
  if (!reference) {
    return { success: false, status: 400, error: "Missing reference" };
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    console.error("Paystack verify blocked: PAYSTACK_SECRET_KEY is not set");
    return { success: false, status: 503, error: "Payment checking is temporarily unavailable." };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let data: any;
  try {
    const response = await guardedFetch(
      "paystack",
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        cache: "no-store",
      },
    );

    data = await safeJson(response);
    if (!response.ok) {
      return {
        success: false,
        status: 502,
        error: data?.message || "Paystack verification failed",
        data,
      };
    }
  } catch (error) {
    console.error("Paystack verify: could not reach Paystack", { reference, error });
    return { success: false, status: 502, error: "Could not reach Paystack to verify this payment" };
  }

  // Persisting is a SEPARATE failure domain from verifying. Folding it into the
  // block above is what produced the original bug: a foreign-key error while
  // recording the payment surfaced to the student as "Unable to verify
  // payment", about a charge Paystack had already confirmed.
  if (data?.data?.status === "success") {
    try {
      // The verify route and /enrollment/success carry no school: the student
      // comes back from Paystack with only a reference. Without this, looking up
      // who paid was refused by tenant isolation, so only the webhook ever
      // recorded money. Same arrangement as the webhook: find the student
      // unscoped, then persist pins their school before writing anything. A
      // caller that is already inside a school (the admin repair) stays there.
      await maybeUnscoped(
        currentTenantId() === null,
        "a Paystack reference carries no tenant; the student it names identifies the school",
        () => persistPaystackTransaction(data.data, fallbackStudentId),
      );
    } catch (error) {
      console.error("Paystack verify: charge confirmed but could not be recorded", { reference, error });
      return {
        success: true,
        status: 200,
        data,
        persistFailed: true,
        error: "Your payment went through, but we could not update your account automatically.",
      };
    }
  }

  return { success: true, status: 200, data };
}
