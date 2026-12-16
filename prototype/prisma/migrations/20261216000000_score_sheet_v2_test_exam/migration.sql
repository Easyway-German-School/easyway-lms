-- The school's grading scheme changed: each skill (Hoeren, Lesen, Sprechen,
-- Schreiben) is now Test /40 + Exam /60 = /100, grand total /400 (replacing
-- Assignment /30 + shared Mock test /10 + Mock exam /60 = /100 total).
--
-- Existing sheets are frozen under the old scheme on purpose — this is a
-- going-forward change, not a retroactive rescale of issued results and
-- certificates. "scoringVersion" is how a row says which scheme it was
-- marked under: every row that exists before this migration runs is backfilled
-- to 1 (old scheme); the column's default then flips to 2, so every sheet
-- created from here on (a student's next level, in particular) is new-scheme
-- without anybody having to set it by hand. Idempotent.

ALTER TABLE "ScoreSheet" ADD COLUMN IF NOT EXISTS "scoringVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ScoreSheet" ALTER COLUMN "scoringVersion" SET DEFAULT 2;

ALTER TABLE "ScoreSheet" ADD COLUMN IF NOT EXISTS "testWriting" DOUBLE PRECISION;
ALTER TABLE "ScoreSheet" ADD COLUMN IF NOT EXISTS "testReading" DOUBLE PRECISION;
ALTER TABLE "ScoreSheet" ADD COLUMN IF NOT EXISTS "testSpeaking" DOUBLE PRECISION;
ALTER TABLE "ScoreSheet" ADD COLUMN IF NOT EXISTS "testListening" DOUBLE PRECISION;
