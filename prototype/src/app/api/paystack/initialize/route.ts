import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { safeJson } from "@/lib/safe-json";
import {
  DEPOSIT_RATE,
  isExamPreparatoryPathway,
  isLevelSellable,
  isTravelPackagePathway,
  privateClassPriceForLevel,
  receivedPaymentFilter,
  REGISTRATION_FEE,
  requiredDepositFor,
  resolvePartialPaymentAmount,
  sumTuitionPayments,
  tuitionFeeFor,
} from "@/lib/payment";
import { LEVELS, nextLevelAfter } from "@/lib/levels";
import { EXAM_PREP_LEVELS } from "@/lib/price-book";
import { signOffForCheckout } from "@/lib/graduation-server";
import { ensureChargeForLevel, loadStudentLedger } from "@/lib/tuition-charges";
import { applyPromoDiscountIfNeeded } from "@/lib/promo-discount";
import { getStudentAccess } from "@/lib/student-access";
import { guardedFetch, isCircuitOpen, PAYMENTS_PAUSED_MESSAGE } from "@/lib/guarded-fetch";
import { retakePrice } from "@/lib/retake-fee";

/**
 * Opens a Paystack checkout.
 *
 * The client picks a STAGE — full, deposit or registration — and nothing more.
 * It used to send the naira figure and the tuition fee too, which the route
 * charged as given: anyone could post `amount: 100, paymentStage: "full"` from
 * devtools and be recorded as having settled their tuition. The price is now
 * derived here from the student's own level and branch, which is also the only
 * way the Abuja premium can be enforced.
 */
export async function POST(request: Request) {
  const session = await requireAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { pathwayId, pathwayName } = body ?? {};
    const requestedStage = String(body?.paymentStage ?? body?.stage ?? "full").toLowerCase();
    const requestType = String(body?.type ?? "").toLowerCase();
    const forNextLevel = Boolean(body?.forNextLevel);
    const forPriorBalance = Boolean(body?.forPriorBalance);
    const forRetake = Boolean(body?.forRetake);

    if (forRetake && (forNextLevel || forPriorBalance || requestType)) {
      return NextResponse.json({ error: "Retake checkout cannot be combined with another payment type." }, { status: 400 });
    }
    if (forRetake && requestedStage !== "full") {
      return NextResponse.json({ error: "Retake tuition must be paid in full." }, { status: 400 });
    }

    const studentRecord = await prisma.student.findUnique({
      where: { userId: session.user.id as string },
      select: {
        id: true,
        level: true,
        classType: true,
        pathway: true,
        levelCompletedFor: true,
        levelCompletedAt: true,
        branch: { select: { name: true } },
        payments: {
          where: { ...receivedPaymentFilter(), deletedAt: null },
          select: { amount: true, status: true, level: true, description: true, createdAt: true },
        },
      },
    });

    if (!studentRecord) {
      return NextResponse.json({ error: "No student record to bill" }, { status: 404 });
    }

    /**
     * PRIVATE CLASS UPGRADE — a separate, simpler checkout from the tuition
     * flow below. One price (by level), no stages, no deposit — a student either
     * pays for one-to-one tuition or does not. Branched here, before the
     * tuition-specific lookups, because none of that logic (sellable levels,
     * deposit stages, pathway enrolment) applies to this purchase.
     */
    if (requestType === "private_class_upgrade") {
      if (studentRecord.classType === "private") {
        return NextResponse.json({ error: "You are already on private tuition." }, { status: 409 });
      }

      const userEmail = String(session.user.email || "").trim().toLowerCase();
      const validEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!validEmailPattern.test(userEmail)) {
        return NextResponse.json(
          { error: "A valid email address is required to process Paystack payments. Please update your account email before proceeding." },
          { status: 400 },
        );
      }

      // Server-derived from the student's own level — the same lookup the upsell card
      // and the lock screen quote from, so the price shown is the price charged.
      const privatePrice = privateClassPriceForLevel(studentRecord.level);

      const secretKey = process.env.PAYSTACK_SECRET_KEY;
      if (!secretKey) {
        console.error("Paystack checkout blocked: PAYSTACK_SECRET_KEY is not set");
        return NextResponse.json(
          {
            error:
              "Online payment is temporarily unavailable. Please try again in a few minutes — if it keeps happening, contact your branch office and they can take the payment directly.",
          },
          { status: 503 },
        );
      }

      const callbackUrlBase = process.env.PAYSTACK_CALLBACK_URL || `${process.env.NEXTAUTH_URL || "http://localhost:3000"}/enrollment/success`;
      const callbackUrl = `${callbackUrlBase}${callbackUrlBase.includes("?") ? "&" : "?"}source=paystack`;

      const paystackResponse = await guardedFetch("paystack", "https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: userEmail,
          amount: privatePrice * 100,
          currency: "NGN",
          reference: `easyway-private-${randomUUID()}-${session.user.id}`,
          callback_url: callbackUrl,
          metadata: {
            kind: "private_class_upgrade",
            userId: session.user.id,
            studentId: studentRecord.id,
            level: studentRecord.level,
          },
        }),
      });

      const paystackData = await safeJson(paystackResponse);
      if (!paystackResponse.ok || !paystackData || !paystackData.status) {
        throw new Error(paystackData?.message || "Paystack initialization failed");
      }

      return NextResponse.json({
        authorizationUrl: paystackData.data.authorization_url,
        authorization_url: paystackData.data.authorization_url,
        reference: paystackData.data.reference,
        amount: privatePrice,
      });
    }

    /**
     * NEXT-LEVEL CHECKOUT — a student who just had their level signed off
     * paying for the level after it, not a top-up on the one they finished.
     *
     * Billed against `nextLevelAfter(level)`, and re-verified here rather than
     * trusted from the client: `forNextLevel` only ever reaches this branch
     * from the "Continue to X" link on an offer the server already decided was
     * eligible, but nothing stops a request being replayed after that changed.
     *
     * The bill is the TRUE total: anything still owed on a level the student
     * has already been in (`priorOpenBalance`, from the tuition ledger — see
     * src/lib/finance/ledger.ts) PLUS the deposit (or full fee) on the level
     * they are moving into. FIFO allocation on the verify side then splits the
     * one payment: the old balance clears first, the remainder lands on the new
     * level. The response carries a `breakdown` so the checkout shows the split.
     * Legacy arrears are never rolled in here — they are chased separately.
     */
    let billingLevel = studentRecord.level;
    let alreadyPaid = sumTuitionPayments(studentRecord.payments);
    let priorOpenBalance = 0;
    let priorOwedLevel: string | null = null;
    let priorBalanceToPay = 0;

    if (forRetake) {
      if (studentRecord.levelCompletedFor !== studentRecord.level || !studentRecord.levelCompletedAt) {
        return NextResponse.json(
          { error: "Your level must be signed off before you can book a discounted retake." },
          { status: 409 },
        );
      }
      const currentPosition = (LEVELS as readonly string[]).indexOf(studentRecord.level.toUpperCase());
      const ledger = await loadStudentLedger(studentRecord.id);
      const previousBalance = ledger.lines.some((line) => {
        const position = (LEVELS as readonly string[]).indexOf(line.level.toUpperCase());
        return position >= 0 && currentPosition >= 0 && position < currentPosition && line.outstanding > 0;
      });
      if (previousBalance) {
        return NextResponse.json(
          { error: "Clear your previous-level tuition balance before booking a retake." },
          { status: 409 },
        );
      }
      billingLevel = studentRecord.level;
      alreadyPaid = 0;
    } else if (forPriorBalance) {
      let balanceBeforeLevel = studentRecord.level;
      if (forNextLevel) {
        if (studentRecord.levelCompletedFor !== studentRecord.level || !studentRecord.levelCompletedAt) {
          return NextResponse.json(
            { error: "Your level has not been signed off yet — no previous-level balance is due." },
            { status: 409 },
          );
        }
        const target = nextLevelAfter(studentRecord.level);
        if (!target) {
          return NextResponse.json({ error: "You are already at the top of the ladder." }, { status: 409 });
        }
        balanceBeforeLevel = target;
      }
      const currentPosition = (LEVELS as readonly string[]).indexOf(balanceBeforeLevel.toUpperCase());
      const ledger = await loadStudentLedger(studentRecord.id);
      const priorLines = ledger.lines.filter((line) => {
        const position = (LEVELS as readonly string[]).indexOf(line.level.toUpperCase());
        return position >= 0 && currentPosition >= 0 && position < currentPosition && line.outstanding > 0;
      });
      priorBalanceToPay = priorLines.reduce((sum, line) => sum + line.outstanding, 0);
      if (priorBalanceToPay <= 0 || priorLines.length === 0) {
        return NextResponse.json({ error: "There is no previous-level balance to settle." }, { status: 409 });
      }
      billingLevel = priorLines[0].level;
      alreadyPaid = priorLines[0].allocated;
    } else if (forNextLevel) {
      // Paying is signing off: a student whose batch ended (or whom the office
      // invited) is signed off here, so nobody waits for a button. Held-back and
      // never-started students still get the 409 below.
      if (studentRecord.levelCompletedFor !== studentRecord.level || !studentRecord.levelCompletedAt) {
        if (await signOffForCheckout(studentRecord.id)) {
          studentRecord.levelCompletedFor = studentRecord.level;
          studentRecord.levelCompletedAt = new Date();
        }
      }
      if (studentRecord.levelCompletedFor !== studentRecord.level || !studentRecord.levelCompletedAt) {
        return NextResponse.json(
          { error: "Your level has not been signed off yet — nothing to continue to." },
          { status: 409 },
        );
      }

      const target = nextLevelAfter(studentRecord.level);
      if (!target || (isExamPreparatoryPathway(studentRecord.pathway) && !(EXAM_PREP_LEVELS as readonly string[]).includes(target))) {
        return NextResponse.json(
          {
            error: isExamPreparatoryPathway(studentRecord.pathway)
              ? "Exam prep runs from A1 to B2. Your branch office quotes anything after B2."
              : "You are already at the top of the ladder.",
          },
          { status: 409 },
        );
      }

      billingLevel = target;

      const ledger = await loadStudentLedger(studentRecord.id);
      const priorLines = ledger.lines.filter(
        (line) => line.outstanding > 0 && !line.legacyArrears && line.level !== target,
      );
      priorOpenBalance = priorLines.reduce((sum, line) => sum + line.outstanding, 0);
      priorOwedLevel = priorLines[0]?.level ?? null;
      // Anything already allocated to the target level's charge (a partial
      // next-level payment made earlier) is credited so we do not double-bill.
      const targetLine = ledger.lines.find((line) => line.level === target);
      alreadyPaid = targetLine ? targetLine.allocated : 0;
    } else {
      const currentPosition = (LEVELS as readonly string[]).indexOf(studentRecord.level.toUpperCase());
      const ledger = await loadStudentLedger(studentRecord.id);
      const previousLevelOutstanding = ledger.lines
        .filter((line) => {
          const position = (LEVELS as readonly string[]).indexOf(line.level.toUpperCase());
          return position >= 0 && currentPosition >= 0 && position < currentPosition;
        })
        .reduce((sum, line) => sum + line.outstanding, 0);
      if (previousLevelOutstanding > 0) {
        return NextResponse.json(
          { error: "Clear your previous-level tuition balance first. This checkout is for your current level." },
          { status: 409 },
        );
      }
    }

    const charge =
      requestedStage !== "registration" && !forRetake
        ? await ensureChargeForLevel({
            studentId: studentRecord.id,
            level: billingLevel,
            origin: forNextLevel ? "next_level_payment" : "signup",
          })
        : null;
    if (requestedStage !== "registration" && !forRetake && !charge) {
      return NextResponse.json(
        { error: `We couldn't prepare the ${billingLevel} tuition balance. No payment has been started; please try again or contact your branch office.` },
        { status: 503 },
      );
    }

    const feeLookup = { level: billingLevel, branch: studentRecord.branch?.name ?? null, classType: studentRecord.classType, pathway: studentRecord.pathway };
    const fullTuitionFee = tuitionFeeFor(feeLookup);
    const grossTuitionFee = forRetake ? retakePrice(fullTuitionFee).fee : fullTuitionFee;

    if (
      isExamPreparatoryPathway(studentRecord.pathway) &&
      requestedStage !== "registration" &&
      !(EXAM_PREP_LEVELS as readonly string[]).includes(String(billingLevel).toUpperCase())
    ) {
      return NextResponse.json(
        { error: "Exam prep runs from A1 to B2. Your branch office quotes anything after B2." },
        { status: 409 },
      );
    }

    if (requestedStage !== "registration" && !forPriorBalance && !isLevelSellable(billingLevel)) {
      return NextResponse.json(
        {
          error:
            `${billingLevel} tuition is quoted by your branch office rather than the portal. Please contact them to pay.`,
        },
        { status: 409 },
      );
    }

    // A promo/referral discount only ever applies to the level a student
    // signed up with — never to a later "Continue to X" next-level purchase.
    // Read from the student's own frozen PromoRedemption, never from the
    // request body (see the comment on this route's price derivation above).
    let discountAmount = 0;

    if (requestedStage !== "registration" && !forRetake) {
      const charge = await ensureChargeForLevel({
        studentId: studentRecord.id,
        level: billingLevel,
        origin: forNextLevel ? "next_level_payment" : "signup",
      });
      if (!charge) {
        return NextResponse.json(
          { error: `We couldn't prepare the ${billingLevel} tuition balance. No payment has been started; please try again or contact your branch office.` },
          { status: 503 },
        );
      }

      if (!forNextLevel && !forRetake) {
        // Best-effort fallback: normally already applied at signup (see
        // api/auth/signup/route.ts) — this only matters if that best-effort
        // step missed, so the discount still lands the first time this
        // student actually reaches checkout.
        await applyPromoDiscountIfNeeded(studentRecord.id, charge.chargeId).catch((error) => {
          console.error("Promo discount application failed at checkout:", error);
        });
        const redemption = await prisma.promoRedemption.findUnique({
          where: { redeemedByStudentId: studentRecord.id },
          select: { discountAmount: true },
        });
        discountAmount = redemption?.discountAmount ?? 0;
      }
    }

    const normalizedTuitionFee = Math.max(0, grossTuitionFee - discountAmount);
    const requiredDeposit =
      discountAmount > 0 && isExamPreparatoryPathway(feeLookup.pathway)
        ? normalizedTuitionFee
        : discountAmount > 0 && !isTravelPackagePathway(feeLookup.pathway)
          ? Math.round(normalizedTuitionFee * DEPOSIT_RATE)
          : requiredDepositFor(feeLookup);

    if (requestedStage !== "registration" && !forNextLevel && !forPriorBalance && !forRetake) {
      const access = await getStudentAccess(studentRecord.id);
      if (!access) {
        return NextResponse.json({ error: "We couldn't verify your current tuition balance. No payment has been started; please try again." }, { status: 503 });
      }
      alreadyPaid = Math.min(normalizedTuitionFee, access.currentLevelPaid);
    }

    // What is genuinely still owed at each stage — never more, so a student who
    // has already deposited is charged the balance instead of the whole fee again.
    //
    // "custom" is a student-chosen amount toward tuition. It is resolved through
    // resolvePartialPaymentAmount, which is the ONLY thing enforcing the 60%
    // floor and the 100% ceiling — the request body's `amount` is otherwise
    // never trusted. The resolved amount is then re-labelled as a plain
    // "deposit" or "full" so the webhook / verify path needs no change: a
    // custom amount that clears the fee is "full" (→ status completed), a
    // custom amount short of it is a (larger) "deposit" (→ status partial).
    const isCustom = requestedStage === "custom";
    let effectivePaymentType: "registration" | "deposit" | "full";
    let amountToCharge: number;

    if (forRetake) {
      effectivePaymentType = "full";
      amountToCharge = normalizedTuitionFee;
    } else if (requestedStage === "registration") {
      effectivePaymentType = "registration";
      amountToCharge = REGISTRATION_FEE;
    } else if (isCustom) {
      const resolved = resolvePartialPaymentAmount({
        requestedAmount: body?.amount,
        tuitionFee: normalizedTuitionFee,
        requiredDeposit,
        alreadyPaid,
      });
      if (!resolved.ok) {
        return NextResponse.json({ error: resolved.error }, { status: 409 });
      }
      amountToCharge = resolved.amount;
      effectivePaymentType = resolved.settlesAccount ? "full" : "deposit";
    } else if (requestedStage === "deposit") {
      effectivePaymentType = "deposit";
      amountToCharge = Math.max(0, requiredDeposit - alreadyPaid);
    } else {
      effectivePaymentType = "full";
      amountToCharge = Math.max(0, normalizedTuitionFee - alreadyPaid);
    }
    if (forPriorBalance) {
      effectivePaymentType = "full";
      amountToCharge = priorBalanceToPay;
    }

    // Exam prep never takes a part payment. A request that would leave a
    // balance is refused. One that happens to clear the fee is recorded as
    // paid in full, not as a deposit.
    if (
      isExamPreparatoryPathway(feeLookup.pathway) &&
      effectivePaymentType !== "registration" &&
      !forPriorBalance
    ) {
      if (alreadyPaid + amountToCharge < normalizedTuitionFee) {
        return NextResponse.json(
          { error: "Exam prep is paid in full. Part payment is not available for this package." },
          { status: 409 },
        );
      }
      effectivePaymentType = "full";
    }

    // The portion of this payment that goes toward the level being bought.
    const targetPortion = amountToCharge;
    // A next-level checkout also collects whatever is still open on a level the
    // student has already been in. FIFO on the verify side does the actual
    // split; here we just bill the sum.
    if (!forPriorBalance) amountToCharge = amountToCharge + priorOpenBalance;

    const breakdown =
      forNextLevel && priorOpenBalance > 0
        ? [
            { level: priorOwedLevel, amount: priorOpenBalance, purpose: "outstanding balance" as const },
            {
              level: billingLevel,
              amount: targetPortion,
              purpose: (effectivePaymentType === "full" ? "balance" : "deposit") as "balance" | "deposit",
            },
          ]
        : null;

    if (amountToCharge <= 0) {
      return NextResponse.json(
        { error: "There is nothing outstanding on your tuition for this level." },
        { status: 409 },
      );
    }

    // The running total this payment would take the student to, as a share of
    // the fee — real percentage for a custom amount, not just 60 or 100.
    const normalizedDepositPercent =
      effectivePaymentType === "full"
        ? 100
        : Math.max(
            1,
            Math.min(100, Math.round(((alreadyPaid + amountToCharge) / Math.max(1, normalizedTuitionFee)) * 100)),
          );
    const requiredThreshold = effectivePaymentType === "deposit" ? requiredDeposit : normalizedTuitionFee;
    const invoiceTotal = forPriorBalance ? priorBalanceToPay : normalizedTuitionFee;

    const resolvedPathway = await prisma.pathway.findFirst({
      where: {
        OR: [
          { id: String(pathwayId || "") },
          { name: pathwayName || "" },
          { name: String(pathwayId || "") },
        ],
      },
    });

    // `pathwayId` in the metadata must be a REAL Pathway row id or nothing at
    // all. It used to fall back to whatever the client sent — and the client
    // sends a display name ("Nursing career path"), three of which have no
    // Pathway row. That name then travelled to Paystack and came back on the
    // callback, where enrolling the student blew up on the foreign key and took
    // the whole verification down with it: money charged, "Unable to verify
    // payment" on screen. The enrolment is optional; a wrong id is not.
    const resolvedPathwayId = resolvedPathway?.id ?? "";
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const callbackUrlBase = process.env.PAYSTACK_CALLBACK_URL || `${process.env.NEXTAUTH_URL || "http://localhost:3000"}/enrollment/success`;
    const callbackUrl = `${callbackUrlBase}${callbackUrlBase.includes("?") ? "&" : "?"}source=paystack`;

    const studentId = studentRecord.id;

    const userEmail = String(session.user.email || "").trim().toLowerCase();
    const validEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const isDev = process.env.NODE_ENV !== "production";
    // Paystack rejects reserved/non-routable TLDs (e.g. .test, .local) with
    // "Invalid Email Address Passed". These pass the regex above, so in
    // development we substitute a Paystack-acceptable email so checkout still opens.
    const reservedTld = /\.(test|local|localhost|example|invalid)$/i.test(userEmail);
    const paystackEmail = validEmailPattern.test(userEmail) && !(reservedTld && isDev)
      ? userEmail
      : isDev
      ? "student@example.com"
      : null;

    if (!secretKey) {
      console.error("Paystack checkout blocked: PAYSTACK_SECRET_KEY is not set");
      return NextResponse.json(
        {
          error:
            "Online payment is temporarily unavailable. Please try again in a few minutes — if it keeps happening, contact your branch office and they can take the payment directly.",
        },
        { status: 503 },
      );
    }

    if (!paystackEmail) {
      return NextResponse.json(
        {
          error: "A valid email address is required to process Paystack payments. Please update your account email before proceeding.",
        },
        { status: 400 }
      );
    }

    const paystackResponse = await guardedFetch("paystack", "https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: paystackEmail,
        amount: amountToCharge * 100,
        currency: "NGN",
        reference: `easyway-${randomUUID()}-${session.user.id}`,
        callback_url: callbackUrl,
        metadata: {
          userId: session.user.id,
          studentId,
          pathwayId: resolvedPathwayId,
          // The name is free text and only ever used for wording the receipt,
          // so it keeps the client's value even when no row matched.
          pathwayName: pathwayName || String(pathwayId || ""),
          totalAmount: String(invoiceTotal),
          depositAmount: String(amountToCharge),
          tuitionFee: String(invoiceTotal),
          baseTuitionFee: forRetake ? String(fullTuitionFee) : "",
          requiredThreshold: String(requiredThreshold),
          depositPercent: String(normalizedDepositPercent),
          paymentType: effectivePaymentType,
          paymentStage: effectivePaymentType,
          forNextLevel: forNextLevel ? "true" : "false",
          forPriorBalance: forPriorBalance ? "true" : "false",
          forRetake: forRetake ? "true" : "false",
          retakeDiscountPercent: forRetake ? "30" : "",
          targetLevel: billingLevel,
          level: billingLevel,
        },
      }),
    });

    const paystackData = await safeJson(paystackResponse);
    if (!paystackResponse.ok || !paystackData || !paystackData.status) {
      throw new Error(paystackData?.message || "Paystack initialization failed");
    }

    return NextResponse.json({
      authorization_url: paystackData.data.authorization_url,
      reference: paystackData.data.reference,
      amount: amountToCharge,
      paymentType: effectivePaymentType,
      // Present on a next-level checkout that is also clearing an old balance,
      // so the page can show "₦X clears A2, ₦Y goes to B1".
      breakdown,
    });
  } catch (error) {
    // Paystack has been failing and calls are paused for a moment. Say exactly that —
    // and that nothing was charged, which is the thing a person mid-checkout fears.
    if (isCircuitOpen(error)) {
      return NextResponse.json({ error: PAYMENTS_PAUSED_MESSAGE }, { status: 503 });
    }
    console.error("Paystack initialization error:", error);
    return NextResponse.json(
      { error: "We couldn't start your payment just now. Please try again — if it keeps failing, contact your branch office." },
      { status: 500 },
    );
  }
}
