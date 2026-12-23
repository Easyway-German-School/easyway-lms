-- Batch splitting (Set A / Set B), going live January 2027 — see
-- src/lib/batch-splitting.ts. `signupSet` is nullable and defaults to NULL
-- (unsplit), so every existing student reads exactly as before. Idempotent.

ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "signupSet" TEXT;

CREATE INDEX IF NOT EXISTS "Student_tenantId_branchId_level_sessionSlot_status_idx"
  ON "Student" ("tenantId", "branchId", "level", "sessionSlot", "status");
