/**
 * Send the missing EMAIL copy of "your certificate is ready" to everyone who
 * already has a certificate.
 *
 * WHY THIS EXISTS, SEPARATELY FROM notify-existing-certificates.ts: KIND.certificateIssued
 * was never in EMAILS_BY_DEFAULT (src/lib/mail-identity.ts) — grouped right next to
 * resultPublished on the settings page, but missing from the set that actually
 * turns the email on. So every certificate-ready notice, including the backfill
 * this script's sibling already ran, sent the bell and the push but never the
 * email. Fixing the default (done in the same commit as this script) only
 * changes behaviour for notifications from this point on — every student who
 * was already notified is permanently skipped by `notify()`'s dedupeKey, so
 * the fix alone would never email any of them. This queues that missing email
 * directly, bypassing notify() instead of re-triggering it (which would also
 * replay the bell and the push, surfacing a second "ready" popup to everyone
 * who already saw one).
 *
 * Idempotent by checking EmailMessage for an existing row to this address with
 * type "certificate.issued" before queueing — safe to re-run.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/email-existing-certificates.ts            # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/email-existing-certificates.ts --commit    # send
 */

import { prisma } from "@/lib/prisma";
import { runUnscoped } from "@/lib/tenant/context";
import { runWithAuditActor } from "@/lib/audit-context";
import { queueEmail } from "@/lib/email-queue";
import { renderNotificationEmail } from "@/lib/notification-email";
import { identityForKind } from "@/lib/mail-identity";
import { mutedChannelsFor } from "@/lib/notification-prefs";
import { KIND } from "@/lib/notification-kinds";

const COMMIT = process.argv.includes("--commit");
const EMAIL_TYPE = KIND.certificateIssued; // "certificate.issued"

async function run() {
  const certificates = await prisma.certificate.findMany({
    where: { revokedAt: null },
    select: {
      id: true,
      level: true,
      student: { select: { id: true, user: { select: { id: true, email: true, name: true } } } },
    },
  });

  const withEmail = certificates.filter((cert) => cert.student?.user?.email);
  console.log(`${certificates.length} certificates on file, ${withEmail.length} with a student email.`);

  const userIds = withEmail.map((cert) => cert.student!.user!.id);
  const muted = await mutedChannelsFor(userIds, EMAIL_TYPE);
  const identity = identityForKind(EMAIL_TYPE).key;

  let queued = 0;
  let mutedCount = 0;
  let alreadySent = 0;
  let failed = 0;

  // Small batches: a few hundred DB existence-checks and queue writes at once
  // is the same pgbouncer connection-limit risk the sibling script hit.
  const BATCH = 5;
  for (let i = 0; i < withEmail.length; i += BATCH) {
    const batch = withEmail.slice(i, i + BATCH);
    await Promise.all(
      batch.map(async (cert) => {
        const user = cert.student!.user!;
        const email = user.email!.trim().toLowerCase();
        try {
          // MutedChannels.email === true means the channel is ALLOWED, not muted
          // (see notification-prefs.ts's `ALLOW_ALL` / `accepts()` in notify.ts).
          if (muted.get(user.id)?.email === false) {
            mutedCount += 1;
            return;
          }
          const existing = await prisma.emailMessage.findFirst({
            where: { to: email, type: EMAIL_TYPE, studentId: cert.student!.id },
            select: { id: true },
          });
          if (existing) {
            alreadySent += 1;
            return;
          }
          if (!COMMIT) {
            queued += 1;
            return;
          }
          await queueEmail({
            to: email,
            subject: "Your certificate is ready",
            html: renderNotificationEmail({
              name: user.name,
              title: "Your certificate is ready",
              body: `Your ${cert.level} certificate has been issued. Open it from the Certificates page to view, print or share it — it carries a serial and a verification link an employer or consulate can check.`,
              link: `/certificates/${cert.id}?new=1`,
              identity,
            }),
            type: EMAIL_TYPE,
            studentId: cert.student!.id,
            identity,
          });
          queued += 1;
        } catch (error) {
          console.error(`Failed to queue email for ${user.name ?? user.email}`, error);
          failed += 1;
        }
      }),
    );
  }

  console.log(
    `\n${queued} ${COMMIT ? "queued" : "would be queued"}, ${alreadySent} already queued/sent, ` +
      `${mutedCount} have email muted for this kind, ${failed} failed.`,
  );
  if (!COMMIT) {
    console.log("Dry run only — re-run with --commit to actually queue these emails.");
  }
}

runWithAuditActor({ source: "script", route: "scripts/email-existing-certificates.ts" }, () =>
  runUnscoped(
    "one-off catch-up email for every certificate issued before KIND.certificateIssued emailed by default",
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
