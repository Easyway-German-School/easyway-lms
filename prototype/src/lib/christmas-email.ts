import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { christmasWordFor, isChristmasEmailWindow } from "@/lib/christmas";
import { EMAIL_BRAND, absoluteUrl, escapeHtml } from "@/lib/email-brand";
import { deliverQueued, unsubscribeUrl, type DrainResult } from "@/lib/email-queue";
import { isTemporaryLogin } from "@/lib/login-upgrade";
import { KIND } from "@/lib/notification-kinds";
import { mutedChannelsFor } from "@/lib/notification-prefs";

/**
 * MERRY CHRISTMAS, BY EMAIL. One message to every student and tutor, Christmas
 * 2026 only.
 *
 * It rides the 15-minute mail cron (lib/cron-jobs.ts) in small batches rather
 * than queueing the whole school at once. The queue is first in, first out, so
 * a thousand greetings dropped in together would hold up the next payment
 * receipt or password reset for hours.
 *
 * NOBODY GETS IT TWICE, and that does not rest on a check-then-write. The row's
 * primary key is derived from the address, so a second cron, a retry, or a
 * person holding two accounts collides in the database and is dropped there.
 */

const TENANT_SLUG = process.env.DEFAULT_TENANT_SLUG || "easyway";
const ID_PREFIX = "xmas2026-";
const BATCH = 100;
const WORKERS = 5;
/** The fast cron is cut off at 60s. Whatever is left stays queued for the ordinary drain. */
const SEND_FOR_MS = 35_000;

export const CHRISTMAS_SUBJECT = "Frohe Weihnachten from all of us at Easyway";

type Role = "student" | "tutor";
export type ChristmasRecipient = { userId: string; studentId: string | null; name: string | null; email: string; role: Role };

export function christmasMessageId(email: string): string {
  return ID_PREFIX + createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 24);
}

/** Real inboxes only: office-made logins and reserved test domains just bounce. */
export function isMailable(email: string | null | undefined): email is string {
  const value = (email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || isTemporaryLogin(value)) return false;
  return !/\.(test|invalid|local|example)$/.test(value) && !/@example\./.test(value);
}

export async function collectChristmasRecipients(): Promise<ChristmasRecipient[]> {
  const tenant = await prisma.tenant.findUnique({ where: { slug: TENANT_SLUG }, select: { id: true } });
  if (!tenant) return [];
  const user = { select: { id: true, name: true, email: true } };
  const [tutors, students] = await Promise.all([
    // An inactive tutor has left the school.
    prisma.lecturer.findMany({ where: { user: { tenantId: tenant.id }, status: { not: "inactive" } }, select: { user } }),
    prisma.student.findMany({ where: { user: { tenantId: tenant.id } }, select: { id: true, user } }),
  ]);

  const byEmail = new Map<string, ChristmasRecipient>();
  const add = (person: { id: string; name: string | null; email: string | null }, role: Role, studentId: string | null) => {
    if (!isMailable(person.email)) return;
    const email = person.email.trim().toLowerCase();
    if (!byEmail.has(email)) byEmail.set(email, { userId: person.id, studentId, name: person.name, email, role });
  };
  // Tutors first, so somebody who is both is thanked as a tutor.
  for (const tutor of tutors) if (tutor.user) add(tutor.user, "tutor", null);
  for (const student of students) if (student.user) add(student.user, "student", student.id);
  return [...byEmail.values()];
}

export async function sendChristmasEmails(now: Date = new Date()): Promise<unknown> {
  if (!isChristmasEmailWindow(now)) return { skipped: "outside the Christmas window" };

  const tenant = await prisma.tenant.findUnique({ where: { slug: TENANT_SLUG }, select: { id: true } });
  if (!tenant) return { skipped: "no school" };

  const [people, done] = await Promise.all([
    collectChristmasRecipients(),
    prisma.emailMessage.findMany({ where: { id: { startsWith: ID_PREFIX } }, select: { id: true } }),
  ]);
  const already = new Set(done.map((row) => row.id));
  const waiting = people.filter((person) => !already.has(christmasMessageId(person.email)));
  if (waiting.length === 0) return { audience: people.length, remaining: 0 };

  // Anybody who has switched announcement emails off keeps that choice.
  const prefs = await mutedChannelsFor(waiting.map((person) => person.userId), KIND.announcement);
  const accepting = waiting.filter((person) => prefs.get(person.userId)?.email ?? true);
  const batch = accepting.slice(0, BATCH);

  await prisma.emailMessage.createMany({
    skipDuplicates: true,
    data: batch.map((person) => ({
      id: christmasMessageId(person.email),
      to: person.email,
      subject: CHRISTMAS_SUBJECT,
      html: renderChristmasEmail(person),
      type: "christmas.2026",
      campaignId: "christmas-2026",
      identity: "support",
      studentId: person.studentId,
      tenantId: tenant.id,
    })),
  });

  const queue = await prisma.emailMessage.findMany({
    where: { id: { in: batch.map((person) => christmasMessageId(person.email)) }, status: "queued" },
  });
  const result: DrainResult = { processed: 0, sent: 0, failed: 0, retrying: 0, skipped: 0 };
  const stopAt = Date.now() + SEND_FOR_MS;
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      while (Date.now() < stopAt) {
        const next = queue.shift();
        if (!next) return;
        await deliverQueued(next, result);
      }
    }),
  );
  return { audience: people.length, remaining: accepting.length - batch.length, ...result };
}

const COPY: Record<Role, { lead: string; body: string; button: string; link: string }> = {
  student: {
    lead: "You did something brave this year. You chose a new language and kept showing up for it.",
    body: "Today there is no homework and no vocabulary list. Eat well, laugh loudly and be with your people. We will be right here, cheering for you, when you come back.",
    button: "Open your present",
    link: "/dashboard",
  },
  tutor: {
    lead: "Thank you for every class, every correction and every bit of patience you gave this year.",
    body: "Your students speak with more confidence because of you. Today there is nothing to mark and nothing to plan. Rest, eat well and enjoy the people you love. You have earned it.",
    button: "Open your present",
    link: "/lecturer/dashboard",
  },
};

/** Table layout and inline styles, for the reasons in email-brand.ts. */
export function renderChristmasEmail(person: Pick<ChristmasRecipient, "userId" | "name" | "email" | "role">, baseUrl?: string): string {
  const base = baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? "";
  const font = EMAIL_BRAND.font;
  const copy = COPY[person.role];
  const first = escapeHtml(person.name?.trim().split(/\s+/)[0] || "friend");
  const word = christmasWordFor(person.userId);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="color-scheme" content="light only" />
<title>${CHRISTMAS_SUBJECT}</title></head>
<body style="margin:0;padding:0;background:#0B3A2C;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Merry Christmas, ${first}. Becca has a small present for you.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0B3A2C" style="background:#0B3A2C;">
<tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:28px;overflow:hidden;">
    <tr><td style="font-size:0;line-height:0;">
      <img src="${absoluteUrl("/mascot/xmas/email-hero.jpg", base)}" width="560" alt="Becca in a Santa hat, celebrating in the snow" style="display:block;width:100%;height:auto;border:0;" />
    </td></tr>
    <tr><td align="center" style="padding:14px 32px 0;font-family:${font};">
      <p style="margin:0;font-size:15px;line-height:22px;font-weight:700;color:#0F6B4A;">Merry Christmas, ${first}</p>
      <h1 style="margin:4px 0 0;font-size:34px;line-height:40px;font-weight:800;letter-spacing:-.6px;color:#14231E;">Frohe Weihnachten!</h1>
      <p style="margin:18px 0 0;font-size:17px;line-height:27px;color:#14231E;">${copy.lead}</p>
      <p style="margin:12px 0 0;font-size:16px;line-height:26px;color:#42534D;">${copy.body}</p>
    </td></tr>
    <tr><td style="padding:26px 32px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FDF6E6;border-radius:22px;">
        <tr><td align="center" style="padding:20px 24px;font-family:${font};">
          <p style="margin:0;font-size:14px;line-height:20px;color:#7A5A14;">Your Christmas word from Becca</p>
          <p style="margin:4px 0 0;font-size:27px;line-height:34px;font-weight:800;color:#B3172B;">${word.word}</p>
          <p style="margin:2px 0 0;font-size:14px;line-height:20px;color:#6B5B3A;">${word.say}</p>
          <p style="margin:8px 0 0;font-size:16px;line-height:24px;color:#14231E;">${word.meaning}</p>
        </td></tr>
      </table>
    </td></tr>
    <tr><td align="center" style="padding:26px 32px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#C8192E" style="border-radius:999px;background:#C8192E;">
        <a href="${absoluteUrl(copy.link, base)}" style="display:inline-block;padding:16px 36px;font:700 16px/20px ${font};color:#ffffff;text-decoration:none;">${copy.button}</a>
      </td></tr></table>
    </td></tr>
    <tr><td align="center" style="padding:26px 32px 32px;font-family:${font};">
      <p style="margin:0;font-size:16px;line-height:24px;color:#14231E;">With love,<br /><strong>Becca and everyone at Easyway</strong></p>
    </td></tr>
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
    <tr><td align="center" style="padding:18px 24px 0;font-family:${font};font-size:12px;line-height:19px;color:#A9CBBD;">
      Easyway German Language School. You are getting this because you study or teach with us.<br />
      <a href="${escapeHtml(unsubscribeUrl(person.email))}" style="color:#A9CBBD;">Unsubscribe from non-essential email</a>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
