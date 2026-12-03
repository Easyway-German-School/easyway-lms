-- The simple gradebook (Assignment /30, Mock test /10, Mock exam /60) and the
-- result report generated from it. Idempotent.

CREATE TABLE IF NOT EXISTS "ScoreSheet" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "level" TEXT NOT NULL,
  "assignmentWriting" DOUBLE PRECISION,
  "assignmentReading" DOUBLE PRECISION,
  "assignmentSpeaking" DOUBLE PRECISION,
  "assignmentListening" DOUBLE PRECISION,
  "mockTest" DOUBLE PRECISION,
  "examWriting" DOUBLE PRECISION,
  "examReading" DOUBLE PRECISION,
  "examSpeaking" DOUBLE PRECISION,
  "examListening" DOUBLE PRECISION,
  "lecturerId" TEXT,
  "report" JSONB,
  "reportSentAt" TIMESTAMP(3),
  "reportSentById" TEXT,
  "reportSeenAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "tenantId" TEXT,
  CONSTRAINT "ScoreSheet_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "ScoreSheet" ADD CONSTRAINT "ScoreSheet_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ScoreSheet" ADD CONSTRAINT "ScoreSheet_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "ScoreSheet_studentId_level_key" ON "ScoreSheet"("studentId", "level");
CREATE INDEX IF NOT EXISTS "ScoreSheet_tenantId_idx" ON "ScoreSheet"("tenantId");
