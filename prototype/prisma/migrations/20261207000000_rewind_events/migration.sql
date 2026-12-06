-- Who generated an EasyWay Rewind card, who actually shared it, and a frozen
-- snapshot of what they saw. Idempotent.

CREATE TABLE IF NOT EXISTS "RewindEvent" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "tenantId" TEXT,
  "role" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "method" TEXT,
  "snapshot" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RewindEvent_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "RewindEvent" ADD CONSTRAINT "RewindEvent_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "RewindEvent" ADD CONSTRAINT "RewindEvent_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "RewindEvent_tenantId_kind_createdAt_idx" ON "RewindEvent"("tenantId", "kind", "createdAt");
CREATE INDEX IF NOT EXISTS "RewindEvent_userId_kind_idx" ON "RewindEvent"("userId", "kind");
