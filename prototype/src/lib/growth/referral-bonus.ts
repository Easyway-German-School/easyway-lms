import type { ProgrammeType } from "@/lib/programme-type";

/**
 * Confirmed 2026-12-15 referral bonus structure for the Ambassador &
 * Influencer Program (every PromoCode with type "influencer" — ambassador,
 * influencer, travel_agent and other partnerType all read from this table).
 *
 * Flat naira amounts per referred candidate who makes a qualifying payment,
 * keyed by what they signed up for (a Travel Package vs any other class/
 * tuition programme) and whether the referrer is tagged a partner company
 * (PromoCode.isPartnerCompany):
 *
 *   Partner companies — 10% of the ₦980k travel package fee, 10% of the
 *   ₦150k class fee.
 *   Everyone else (individual ambassadors, influencers, travel agents not
 *   tagged a company) — 5% of the ₦980k travel package fee, a flat ₦10,000
 *   for a class referral (the business's own figure, not a percent).
 *
 * These are flat amounts, not computed off the actual payment received —
 * the reference fees above are what they're a percentage OF, not what gets
 * read back out of a specific payment (a travel package paid in
 * installments must not change the bonus).
 */
export const REFERRAL_BONUS_TABLE = {
  partnerCompany: { travel_package: 98_000, class: 15_000 },
  other: { travel_package: 49_000, class: 10_000 },
} as const;

/** A PromoCode's commission for one referred candidate, by what they signed up for. */
export function referralBonusAmount(opts: { isPartnerCompany: boolean; programmeType: ProgrammeType }): number {
  const table = opts.isPartnerCompany ? REFERRAL_BONUS_TABLE.partnerCompany : REFERRAL_BONUS_TABLE.other;
  return opts.programmeType === "travel_package" ? table.travel_package : table.class;
}
