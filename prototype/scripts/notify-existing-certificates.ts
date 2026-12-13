/**
 * Tell every student who already holds a certificate that it exists.
 *
 * WHY: `issueCertificateForStudent` is the common path — a student's own
 * first visit to /certificates auto-mints their document — and until this
 * session it never notified anyone. Only the separate admin bulk-issue route
 * (`/api/admin/certificates/issue`) sent the "ready" email/notification, and
 * that tool is rarely the one that actually minted most certificates. The
 * result: most students who have a certificate were never told. That reads,
 * from their side, as "certificates don't work" — they never knew to look.
 *
 * `issueCertificateForStudent` now notifies on every fresh creation (see
 * src/lib/certificates.ts) — that covers everyone going forward. This script
 * is the one-off catch-up for everyone who already has a certificate from
 * before that change.
 *
 * Uses the SAME dedupeKey (`certificate.issued:{certificateId}`) the real
 * code now uses, so it is safe to run even for students the admin tool
 * already notified — `notify()` skips anyone who already holds that key —
 * and safe to re-run if it is ever interrupted.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/notify-existing-certificates.ts            # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/notify-existing-certificates.ts --commit    # send
 */

import { prisma } from "@/lib/prisma";
import { runUnscoped } from "@/lib/tenant/context";
import { runWithAuditActor } from "@/lib/audit-context";
import { KIND, notify } from "@/lib/notify";

const COMMIT = process.argv.includes("--commit");

async function run() {
  const certificates = await prisma.certificate.findMany({
    where: { revokedAt: null },
    select: { id: true, studentId: true, level: true, studentName: true },
  });

  console.log(`${certificates.length} certificates on file.`);
  if (!COMMIT) {
    console.log("Dry run — would notify all of the above (duplicates are skipped by dedupeKey). Re-run with --commit to send.");
    return;
  }

  let sent = 0;
  let skipped = 0;
  // Small batches, not Promise.all over the whole table: this fans out to the
  // email provider and the push service, and a few hundred requests at once
  // is the kind of burst that gets a sending account rate-limited. Also kept
  // under the pgbouncer connection limit (9) — 20 at once exhausted the pool
  // and timed out a chunk of sends the first time this ran.
  const BATCH = 5;
  for (let i = 0; i < certificates.length; i += BATCH) {
    const batch = certificates.slice(i, i + BATCH);
    const results = await Promise.all(
      batch.map((cert) =>
        notify({
          to: { studentIds: [cert.studentId] },
          kind: KIND.certificateIssued,
          title: "Your certificate is ready",
          message: `Your ${cert.level} certificate has been issued.`,
          emailBody: `Your ${cert.level} certificate has been issued. Open it from the Certificates page to view, print or share it — it carries a serial and a verification link an employer or consulate can check.`,
          link: `/certificates/${cert.id}?new=1`,
          push: true,
          dedupeKey: `certificate.issued:${cert.id}`,
        }).then(
          (result) => ({ ok: true as const, result }),
          (error) => ({ ok: false as const, error }),
        ),
      ),
    );
    for (const [index, outcome] of results.entries()) {
      const cert = batch[index];
      if (!outcome.ok) {
        console.error(`Failed to notify ${cert.studentName} (${cert.level})`, outcome.error);
        skipped += 1;
      } else {
        sent += 1;
      }
    }
  }

  console.log(`\n${sent} notified (or already were), ${skipped} failed.`);
}

runWithAuditActor({ source: "script", route: "scripts/notify-existing-certificates.ts" }, () =>
  runUnscoped(
    "one-off catch-up notice for every certificate issued before issueCertificateForStudent notified on its own",
    run,
  ),
)
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
