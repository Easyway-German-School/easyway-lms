import { prisma } from "@/lib/prisma";
import { nextLevelAfter } from "@/lib/levels";
import { isTuitionPayment } from "@/lib/payment";
import { resolveCommissionAmount, resolveStudentReferralReward } from "@/lib/promo-pricing";
import { programmeTypeForPathway } from "@/lib/programme-type";
import { referralBonusAmount } from "@/lib/growth/referral-bonus";

/**
 * Accrue a PromoPayout (influencer commission, or a student referrer's
 * credit) off the first qualifying tuition payment a referred/influenced
 * student makes. Mirrors recordCommissionForPayment's shape and call sites
 * (Paystack webhook, Stripe webhook, admin manual-payment route):
 *   - a no-op when the payer has no PromoRedemption at all (most payments);
 *   - a no-op unless the payment is received tuition (the registration fee is
 *     not qualifying tuition);
 *   - ONE accrual per redemption, ever, not one per payment: a second
 *     qualifying payment from the same student (a balance top-up) does not
 *     double the payout. Guarded by checking for an existing PromoPayout on
 *     the redemption before creating one, same race-safety reasoning as
 *     recordCommissionForPayment's paymentId uniqueness check.
 */
export async function recordPromoRewardForPayment(paymentId: string): Promise<void> {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, studentId: true, amount: true, description: true, status: true, tenantId: true },
  });
  if (!payment || !isTuitionPayment(payment)) return;

  const redemption = await prisma.promoRedemption.findUnique({
    where: { redeemedByStudentId: payment.studentId },
    select: { id: true, promoCodeId: true },
  });
  if (!redemption) return;

  const existing = await prisma.promoPayout.findFirst({ where: { promoRedemptionId: redemption.id } });
  if (existing) return;

  const code = await prisma.promoCode.findUnique({
    where: { id: redemption.promoCodeId },
    select: { type: true, commissionPercent: true, commissionFlat: true, ownerStudentId: true, isPartnerCompany: true },
  });
  if (!code) return;

  let amount: number;
  if (code.type === "student_referral") {
    amount = resolveStudentReferralReward(code, payment.amount);
  } else if (code.commissionPercent != null || code.commissionFlat != null) {
    // An admin-negotiated custom rate on this specific code overrides the
    // standard Ambassador & Influencer Program bonus table below.
    amount = resolveCommissionAmount(code, payment.amount);
  } else {
    const referredStudent = await prisma.student.findUnique({
      where: { id: payment.studentId },
      select: { pathway: true },
    });
    amount = referralBonusAmount({
      isPartnerCompany: code.isPartnerCompany,
      programmeType: programmeTypeForPathway(referredStudent?.pathway),
    });
  }
  if (amount <= 0) return;

  let creditLevel: string | null = null;
  if (code.type === "student_referral" && code.ownerStudentId) {
    const referrer = await prisma.student.findUnique({
      where: { id: code.ownerStudentId },
      select: { level: true },
    });
    if (referrer) creditLevel = nextLevelAfter(referrer.level);
  }

  await prisma.promoPayout.create({
    data: {
      promoRedemptionId: redemption.id,
      promoCodeId: redemption.promoCodeId,
      paymentId: payment.id,
      amount,
      kind: code.type === "influencer" ? "commission" : "referral_credit",
      creditLevel,
      status: "pending",
      tenantId: payment.tenantId,
    },
  });
}
