/**
 * Re-sync every issued certificate with the student's actual result.
 *
 * WHY: `issueCertificateForStudent` (src/lib/certificates.ts) freezes a
 * certificate's averageScore / passed / kind / award the day it is first
 * issued. On a production check (2026-12-12) every one of the school's 194
 * certificates predates the paper-gradebook/result-report feature entirely —
 * none has a sent ScoreSheet report — so every certificate's figures came
 * from `courseworkAverage(grades)` at the moment the session was marked
 * complete, which is often BEFORE the tutor finished entering marks. Nothing
 * ever goes back and recomputes it: a student whose tutor entered marks later
 * can hold a certificate reading "F" / Certificate of Completion while their
 * own results page shows 94%, because the two read from the same Grade rows
 * but at different times. This is the A1 Online Evening batch's complaint.
 *
 * Two sources of truth, newest first:
 *   1. An already-sent ScoreSheet report for (studentId, level) — the figure
 *      `publishOne` would use on a fresh send.
 *   2. For a certificate matching the student's CURRENT level only: the live
 *      Grade rows, computed exactly as `issueCertificateForStudent` computes
 *      them for a brand new certificate. Grade rows carry no `level` column,
 *      so this is only a reliable live source for the level the student is
 *      actually sitting right now — a certificate for an earlier level the
 *      student has since moved on from has no live figure to check against
 *      and is left alone (reported separately, not silently treated as
 *      correct).
 *
 * Idempotent: a certificate already agreeing with its source is left alone,
 * so running this again after the next batch's results go out costs nothing.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/resync-certificate-results.ts            # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/resync-certificate-results.ts --commit    # write
 */

import { prisma } from "@/lib/prisma";
import { runUnscoped } from "@/lib/tenant/context";
import { runWithAuditActor } from "@/lib/audit-context";
import { readReport } from "@/lib/score-sheet-server";
import { hasPassed, awardFor, courseworkAverage } from "@/lib/grading";

const COMMIT = process.argv.includes("--commit");

async function run() {
  const certificates = await prisma.certificate.findMany({
    where: { revokedAt: null },
    select: {
      id: true,
      studentId: true,
      level: true,
      studentName: true,
      averageScore: true,
      passed: true,
      kind: true,
      award: true,
    },
  });

  // Batched, not one round trip per certificate — see the note above.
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

  let corrected = 0;
  let unchanged = 0;
  let noLiveSource = 0;

  const updates: Array<{ id: string; averageScore: number; passed: boolean; kind: string; award: string }> = [];

  for (const cert of certificates) {
    // Source 1: an already-sent result report for this exact level.
    const sheet = sheetByKey.get(`${cert.studentId}:${cert.level}`);
    const sentReport = sheet ? readReport(sheet.report) : null;

    let liveAverage: number | null = null;
    let source = "";
    if (sentReport) {
      liveAverage = sentReport.total;
      source = "sent result report";
    } else {
      // Source 2: live Grade rows, but only when this certificate is for the
      // level the student is CURRENTLY sitting — see the file header.
      const student = studentById.get(cert.studentId);
      if (student && student.level.toUpperCase() === cert.level.toUpperCase()) {
        const latestPerSkill = new Map<string, { type: string; score: number }>();
        for (const grade of student.grades) {
          if (!latestPerSkill.has(grade.type)) latestPerSkill.set(grade.type, grade);
        }
        liveAverage = courseworkAverage([...latestPerSkill.values()]);
        source = "live gradebook";
      }
    }

    if (liveAverage === null) {
      noLiveSource += 1;
      continue;
    }

    const wantPassed = hasPassed(liveAverage);
    const wantKind = wantPassed ? "achievement" : "completion";
    const wantAward = awardFor(liveAverage);

    const agrees =
      cert.averageScore === liveAverage &&
      cert.passed === wantPassed &&
      cert.kind === wantKind &&
      cert.award === wantAward;

    if (agrees) {
      unchanged += 1;
      continue;
    }

    corrected += 1;
    console.log(
      `${COMMIT ? "Fixing" : "Would fix"} ${cert.studentName} (${cert.level}), from ${source}: ` +
        `averageScore ${cert.averageScore} -> ${liveAverage}, kind ${cert.kind} -> ${wantKind}, award ${cert.award} -> ${wantAward}`,
    );

    if (COMMIT) {
      updates.push({ id: cert.id, averageScore: liveAverage, passed: wantPassed, kind: wantKind, award: wantAward });
    }
  }

  // Same reasoning as the read side: one write at a time, serially, is the
  // slow way to do this over a long link. $transaction sends the batch as one
  // round trip's worth of statements.
  if (COMMIT && updates.length > 0) {
    const WRITE_BATCH = 50;
    for (let i = 0; i < updates.length; i += WRITE_BATCH) {
      await prisma.$transaction(
        updates.slice(i, i + WRITE_BATCH).map((u) =>
          prisma.certificate.update({
            where: { id: u.id },
            data: { averageScore: u.averageScore, passed: u.passed, kind: u.kind, award: u.award },
          }),
        ),
      );
    }
  }

  console.log(
    `\n${corrected} ${COMMIT ? "fixed" : "would be fixed"}, ${unchanged} already correct, ` +
      `${noLiveSource} have no live source to check against (an earlier level the student has moved on from, left untouched).`,
  );
  if (!COMMIT && corrected > 0) {
    console.log("Dry run only — re-run with --commit to write these changes.");
  }
}

runWithAuditActor(
  { source: "script", route: "scripts/resync-certificate-results.ts" },
  () =>
    runUnscoped(
      "one-off resync of every tenant's certificates against their already-sent result reports",
      run,
    ),
)
  .then(async () => {
    await prisma.$disconnect();
    // Importing the ordinary app prisma client also starts the price-book
    // cache's background refresh timer (src/lib/price-book-refresh.ts),
    // which keeps the event loop alive forever. A one-off script has to force
    // the exit once its own work is done, or it just sits there looking hung.
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
