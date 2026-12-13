/**
 * Re-sync every issued certificate with the student's actual result.
 *
 * See src/lib/certificate-resync.ts for the full reasoning — this script is
 * now a thin wrapper around `planCertificateResync` / `applyCertificateResync`,
 * the same logic the admin "Fix a certificate" tool
 * (/api/admin/certificates/resync) uses, kept here for a whole-school,
 * command-line run.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/resync-certificate-results.ts            # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/resync-certificate-results.ts --commit    # write
 */

import { prisma } from "@/lib/prisma";
import { runUnscoped } from "@/lib/tenant/context";
import { runWithAuditActor } from "@/lib/audit-context";
import { planCertificateResync, applyCertificateResync } from "@/lib/certificate-resync";

const COMMIT = process.argv.includes("--commit");

async function run() {
  const plan = await planCertificateResync();

  for (const entry of plan.toFix) {
    console.log(
      `${COMMIT ? "Fixing" : "Would fix"} ${entry.studentName} (${entry.level}), from ${entry.source}: ` +
        `averageScore ${entry.from.averageScore} -> ${entry.to.averageScore}, kind ${entry.from.kind} -> ${entry.to.kind}, ` +
        `award ${entry.from.award} -> ${entry.to.award}`,
    );
  }

  if (COMMIT && plan.toFix.length > 0) {
    await applyCertificateResync(plan.toFix);
  }

  console.log(
    `\n${plan.toFix.length} ${COMMIT ? "fixed" : "would be fixed"}, ${plan.unchanged} already correct, ` +
      `${plan.noLiveSource} have no live source to check against (an earlier level the student has moved on from, left untouched).`,
  );
  if (!COMMIT && plan.toFix.length > 0) {
    console.log("Dry run only — re-run with --commit to write these changes.");
  }
}

runWithAuditActor({ source: "script", route: "scripts/resync-certificate-results.ts" }, () =>
  runUnscoped(
    "one-off resync of every tenant's certificates against their live result",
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
