-- Tags a PromoCode's owner as a partner company (vs an individual
-- ambassador/influencer/other partner) for the referral bonus structure.
-- Idempotent.

ALTER TABLE "PromoCode" ADD COLUMN IF NOT EXISTS "isPartnerCompany" BOOLEAN NOT NULL DEFAULT false;
