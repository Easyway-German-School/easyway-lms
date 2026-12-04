-- 20261128090000 dropped the old (studentId, date) rule with DROP CONSTRAINT,
-- but this repository created it as a unique INDEX, so a database built from
-- these migrations would still carry it. The live database already does not.
DROP INDEX IF EXISTS "Attendance_studentId_date_key";
