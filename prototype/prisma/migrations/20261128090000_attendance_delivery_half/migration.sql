-- Hybrid campus + online tutors each need their own attendance row on the same
-- calendar day. Drop the old (studentId, date) unique key and replace it with
-- (studentId, date, deliveryHalf). Existing rows become the campus half so a
-- physical-only history stays one mark per day.

ALTER TABLE "Attendance" ADD COLUMN IF NOT EXISTS "deliveryHalf" TEXT NOT NULL DEFAULT 'campus';
ALTER TABLE "Attendance" ADD COLUMN IF NOT EXISTS "markedById" TEXT;

-- Online-only students' historical marks belong on the online half.
UPDATE "Attendance" AS a
SET "deliveryHalf" = 'online'
FROM "Student" s
WHERE a."studentId" = s."id"
  AND LOWER(COALESCE(s."deliveryMode", '')) = 'online'
  AND a."deliveryHalf" = 'campus';

ALTER TABLE "Attendance" DROP CONSTRAINT IF EXISTS "Attendance_studentId_date_key";

CREATE UNIQUE INDEX IF NOT EXISTS "Attendance_studentId_date_deliveryHalf_key"
  ON "Attendance"("studentId", "date", "deliveryHalf");

CREATE INDEX IF NOT EXISTS "Attendance_studentId_date_idx"
  ON "Attendance"("studentId", "date");

-- Assignments already scoped by sitting in application code; ensure the column exists.
ALTER TABLE "Assignment" ADD COLUMN IF NOT EXISTS "sessionSlot" TEXT;
