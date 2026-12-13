import { prisma } from "@/lib/prisma";
import { readReport } from "@/lib/score-sheet-server";
import { hasPassed, awardFor, courseworkAverage } from "@/lib/grading";

/**
 * Re-check issued certificates against the student's actual result.
 *
 * `issueCertificateForStudent` (src/lib/certificates.ts) freezes a
 * certificate's averageScore / passed / kind / award the day it is first
 * issued, and nothing goes back and recomputes it — a certificate issued
 * before the tutor finished entering marks is stuck with whatever the
 * average was at that moment. This is the one place that re-derives the
 * right answer, shared by the admin "Fix a certificate" tool
 * (/api/admin/certificates/resync) and the one-off backfill script
 * (scripts/resync-certificate-results.ts), so the two cannot drift apart.
 *
 * Two sources of truth, in order:
 *   1. An already-sent ScoreSheet report for (studentId, level).
 *   2. For a certificate matching the student's CURRENT level only: the live
 *      Grade rows, computed exactly as a fresh issuance would. Grade rows
 *      carry no `level` column, so this is only a reliable live source for
 *      the level the student is sitting right now — a certificate for an
 *      earlier level the student has since moved on from has nothing live to
 *      check it against and is reported as such, not silently left alone.
 */

export type CertificateResyncEntry = {
  certificateId: string;
  studentId: string;
  studentName: string;
  level: string;
  from: { averageScore: number | null; kind: string; award: string };
  to: { averageScore: number; passed: boolean; kind: string; award: string };
  source: "sent result report" | "live gradebook";
};

export type CertificateResyncPlan = {
  toFix: CertificateResyncEntry[];
  unchanged: number;
  /** An earlier level the student has moved on from — nothing live to check against. */
  noLiveSource: number;
};

/** Pass `studentId` to plan just one student's certificates (the admin "fix this one" action). */
export async function planCertificateResync(options: { studentId?: string } = {}): Promise<CertificateResyncPlan> {
  const certificates = await prisma.certificate.findMany({
    where: { revokedAt: null, ...(options.studentId ? { studentId: options.studentId } : {}) },
    select: { id: true, studentId: true, level: true, studentName: true, averageScore: true, passed: true, kind: true, award: true },
  });
  if (certificates.length === 0) return { toFix: [], unchanged: 0, noLiveSource: 0 };

  const studentIds = [...new Set(certificates.map((cert) => cert.studentId))];
  const [sheets, students] = await Promise.all([
    prisma.scoreSheet.findMany({
      where: { studentId: { in: studentIds }, reportSentAt: { not: null } },
      select: { studentId: true, level: true, report: true },
    }),
    prisma.student.findMany({
      where: { id: { in: studentIds } },
      select: {
        id: true,
        level: true,
        grades: { where: { examId: null }, orderBy: { createdAt: "desc" }, select: { type: true, score: true } },
      },
    }),
  ]);
  const sheetByKey = new Map(sheets.map((sheet) => [`${sheet.studentId}:${sheet.level}`, sheet]));
  const studentById = new Map(students.map((student) => [student.id, student]));

  const plan: CertificateResyncPlan = { toFix: [], unchanged: 0, noLiveSource: 0 };

  for (const cert of certificates) {
    const sheet = sheetByKey.get(`${cert.studentId}:${cert.level}`);
    const sentReport = sheet ? readReport(sheet.report) : null;

    let liveAverage: number | null = null;
    let source: CertificateResyncEntry["source"] = "live gradebook";
    if (sentReport) {
      liveAverage = sentReport.total;
      source = "sent result report";
    } else {
      const student = studentById.get(cert.studentId);
      if (student && student.level.toUpperCase() === cert.level.toUpperCase()) {
        const latestPerSkill = new Map<string, { type: string; score: number }>();
        for (const grade of student.grades) {
          if (!latestPerSkill.has(grade.type)) latestPerSkill.set(grade.type, grade);
        }
        liveAverage = courseworkAverage([...latestPerSkill.values()]);
      }
    }

    if (liveAverage === null) {
      plan.noLiveSource += 1;
      continue;
    }

    const wantPassed = hasPassed(liveAverage);
    const wantKind = wantPassed ? "achievement" : "completion";
    const wantAward = awardFor(liveAverage);

    const agrees =
      cert.averageScore === liveAverage && cert.passed === wantPassed && cert.kind === wantKind && cert.award === wantAward;

    if (agrees) {
      plan.unchanged += 1;
      continue;
    }

    plan.toFix.push({
      certificateId: cert.id,
      studentId: cert.studentId,
      studentName: cert.studentName,
      level: cert.level,
      from: { averageScore: cert.averageScore, kind: cert.kind, award: cert.award },
      to: { averageScore: liveAverage, passed: wantPassed, kind: wantKind, award: wantAward },
      source,
    });
  }

  return plan;
}

/** Writes every entry `planCertificateResync` found wrong. */
export async function applyCertificateResync(entries: CertificateResyncEntry[]): Promise<void> {
  const WRITE_BATCH = 50;
  for (let i = 0; i < entries.length; i += WRITE_BATCH) {
    await prisma.$transaction(
      entries.slice(i, i + WRITE_BATCH).map((entry) =>
        prisma.certificate.update({
          where: { id: entry.certificateId },
          data: {
            averageScore: entry.to.averageScore,
            passed: entry.to.passed,
            kind: entry.to.kind,
            award: entry.to.award,
          },
        }),
      ),
    );
  }
}
