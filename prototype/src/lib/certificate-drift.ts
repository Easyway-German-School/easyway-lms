/**
 * THE NIGHTLY GUARD FOR THE CERTIFICATE GATE.
 *
 * Dec 2026: a student's settled B1 certificate read PROVISIONAL because the
 * page computed "owed, lifetime" instead of "owed, through B1" — her B2
 * charge, for a level she had not even finished, was blocking a document she
 * had already earned. The fix (lib/finance/ledger.ts's
 * `outstandingThroughLevel`, and `toCertificateView` now computing it itself
 * instead of trusting a number handed in) closes that exact hole, and a unit
 * test pins it down for every future change to that function.
 *
 * What a unit test cannot see is PRODUCTION DATA: a TuitionCharge or
 * Certificate whose `level` column holds something the ladder does not
 * recognize is invisible to `outstandingThroughLevel` in BOTH directions —
 * an unpaid charge like that can never gate any certificate, and a
 * certificate filed under it is never gated correctly either. That is a
 * different way into the same blind spot, and it can appear without anyone
 * touching this file again: a hand-edited record, an import, a level rename
 * that missed one row.
 *
 * This sweep is the automatic half of catching it. The manual half is the
 * same check, run per student — see `ruleUnrecognizedLevelLabel` in
 * lib/diagnose.ts, reachable from Mission Control's Diagnose panel and its
 * bulk Scan. Both read the SAME ladder (`isRecognizedLevel`); there is only
 * one definition of "a level the gate understands" in this codebase.
 */

import { prisma } from "@/lib/prisma";
import { isRecognizedLevel } from "@/lib/finance/ledger";
import { recordIncident } from "@/lib/incidents";

export type CertificateLevelDriftFinding =
  | { kind: "charge"; studentId: string; chargeId: string; level: string }
  | { kind: "certificate"; studentId: string; certificateId: string; level: string };

/**
 * Every open TuitionCharge and live Certificate whose `level` does not
 * resolve on the A1→C2 ladder. Two cheap, indexed reads — no ledger built,
 * no per-student loop — so this is safe to run nightly across the whole
 * school regardless of how many students there are.
 */
export async function findUnrecognizedCertificateLevels(): Promise<CertificateLevelDriftFinding[]> {
  const [charges, certificates] = await Promise.all([
    prisma.tuitionCharge.findMany({
      where: { deletedAt: null },
      select: { id: true, level: true, studentId: true },
    }),
    prisma.certificate.findMany({
      where: { revokedAt: null },
      select: { id: true, level: true, studentId: true },
    }),
  ]);

  const findings: CertificateLevelDriftFinding[] = [];
  for (const charge of charges) {
    if (!isRecognizedLevel(charge.level)) {
      findings.push({ kind: "charge", studentId: charge.studentId, chargeId: charge.id, level: charge.level });
    }
  }
  for (const certificate of certificates) {
    if (!isRecognizedLevel(certificate.level)) {
      findings.push({ kind: "certificate", studentId: certificate.studentId, certificateId: certificate.id, level: certificate.level });
    }
  }
  return findings;
}

/**
 * Runs the check and raises a Mission Control incident for each finding.
 *
 * `kind: "drift"` incidents are `severity: "high"` by default (see
 * `severityFor` in lib/incidents.ts) and notify Mission Control's admins the
 * same run — nobody has to open the Diagnose panel for this one to surface.
 * One fingerprint per record (not per run), so a problem that is not yet
 * fixed does not re-notify every night — only its occurrence count climbs.
 */
export async function sweepCertificateLevelDrift(): Promise<{ findings: number }> {
  const findings = await findUnrecognizedCertificateLevels();
  for (const finding of findings) {
    const recordId = finding.kind === "charge" ? finding.chargeId : finding.certificateId;
    await recordIncident({
      kind: "drift",
      source: "cron",
      route: "cron:certificate-level-drift",
      severity: "high",
      message:
        finding.kind === "charge"
          ? `TuitionCharge ${recordId} has an unrecognized level "${finding.level}" — invisible to every certificate's debt gate`
          : `Certificate ${recordId} has an unrecognized level "${finding.level}" — its own debt gate cannot evaluate correctly`,
      context: { studentId: finding.studentId, recordId, level: finding.level, kind: finding.kind },
    });
  }
  return { findings: findings.length };
}
