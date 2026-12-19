import { EMAIL_BRAND, absoluteUrl, emailShell, escapeHtml } from "@/lib/email-brand";
import type { RewindData } from "@/lib/rewind";

/**
 * THE HOLIDAY REWIND EMAIL.
 *
 * Why this exists: Rewind launched two weeks ago behind a tap-to-unlock word
 * game, reachable only by finding /rewind yourself, and in two weeks not one
 * person had reached their card. The fix isn't a better game — it's not
 * making people find it at all. The school just closed for the year, which is
 * exactly the moment an inbox has room for a "here's your year" email instead
 * of competing with class reminders and payment notices. This is that email,
 * one per person, their own real numbers.
 *
 * TABLE LAYOUT, INLINE STYLES, NO WEBFONTS — same constraint as every other
 * template in email-brand.ts: Outlook's Word engine, no flexbox, no grid.
 * This is a parallel hand-built rendering of what RewindPosterCard draws in
 * the browser, not a shared component — an email can't run React or
 * framer-motion, so the two are kept in sync by eye, not by code.
 */

const B = EMAIL_BRAND;

function absolute(link: string, baseUrl?: string): string {
  return absoluteUrl(link, baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? "");
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * The card itself, as an email-safe table. Photo if we have one, otherwise
 * the same initial-in-a-circle the live card falls back to. No icon glyphs —
 * this codebase draws icons as inline SVG components, which an email client
 * cannot render; the archetype carries its label and line instead.
 */
function cardBlock(data: RewindData, photoUrl: string | null): string {
  const avatar = photoUrl
    ? `<img src="${escapeHtml(photoUrl)}" width="72" height="72" alt="" style="display:block;width:72px;height:72px;border-radius:50%;object-fit:cover;border:2px solid ${B.orange};" />`
    : `<table role="presentation" width="72" height="72" cellpadding="0" cellspacing="0" style="width:72px;height:72px;border-radius:50%;background:${B.teal};"><tr><td align="center" valign="middle" style="font:700 28px/72px ${B.font};color:#ffffff;">${escapeHtml(data.initial)}</td></tr></table>`;

  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;background:#0b0b0c;border-radius:16px;">
  <tr><td style="padding:28px 24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td width="72">${avatar}</td>
        <td style="padding-left:14px;" valign="middle">
          <p style="margin:0;font:700 11px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${B.orange};">EasyWay Rewind · ${data.year}</p>
          <p style="margin:4px 0 0;font:700 19px/1.3 ${B.font};color:#ffffff;">${escapeHtml(data.name)}</p>
        </td>
      </tr>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;">
      <tr>
        <td align="center" style="padding:0 6px;">
          <p style="margin:0;font:800 40px/1 ${B.font};color:#ffffff;">${data.hours}<span style="font-size:16px;">h</span></p>
          <p style="margin:4px 0 0;font:600 11px/1.3 ${B.font};color:rgba(255,255,255,.55);">${data.role === "tutor" ? "delivered" : "in class"}</p>
        </td>
        <td align="center" style="padding:0 6px;">
          <p style="margin:0;font:800 40px/1 ${B.font};color:#ffffff;">${data.classesCount}</p>
          <p style="margin:4px 0 0;font:600 11px/1.3 ${B.font};color:rgba(255,255,255,.55);">${escapeHtml(data.classesLabel)}</p>
        </td>
        <td align="center" style="padding:0 6px;">
          <p style="margin:0;font:800 40px/1 ${B.font};color:#ffffff;">${data.streakDays}</p>
          <p style="margin:4px 0 0;font:600 11px/1.3 ${B.font};color:rgba(255,255,255,.55);">day streak</p>
        </td>
      </tr>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;">
      <tr><td style="border-top:1px solid rgba(255,255,255,.12);padding-top:18px;">
        <p style="margin:0;font:700 10px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${B.orange};">Your style</p>
        <p style="margin:6px 0 0;font:700 17px/1.3 ${B.font};color:#ffffff;">${escapeHtml(data.archetype.label)}</p>
        <p style="margin:4px 0 0;font:400 13px/1.5 ${B.font};color:rgba(255,255,255,.65);">${escapeHtml(data.archetype.line)}</p>
      </td></tr>
    </table>
  </td></tr>
</table>`;
}

/** For anybody with no real year to show yet — still warm, no awkward zeros. */
function noCardBlock(): string {
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;background:#0b0b0c;border-radius:16px;">
  <tr><td style="padding:28px 24px;text-align:center;">
    <p style="margin:0;font:700 11px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${B.orange};">EasyWay Rewind</p>
    <p style="margin:10px 0 0;font:700 18px/1.4 ${B.font};color:#ffffff;">Yours is still being written.</p>
    <p style="margin:8px 0 0;font:400 13px/1.6 ${B.font};color:rgba(255,255,255,.65);">Open it anyway — new term, new card, and you'll be one of the first to see what it looks like once classes start adding up.</p>
  </td></tr>
</table>`;
}

export function renderRewindHolidayEmail({
  recipientName,
  data,
  photoUrl,
  baseUrl,
}: {
  recipientName: string | null;
  /** Null for anyone with no real Rewind data yet (brand new, or opted out of analytics). */
  data: RewindData | null;
  photoUrl: string | null;
  baseUrl?: string;
}): string {
  const first = firstName(recipientName ?? data?.name ?? "there");
  const link = absolute("/rewind", baseUrl);

  const content = `
<tr><td style="padding:28px 24px 8px;font-family:${B.font};">
  <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${B.orange};">EasyWay has closed for the holidays</p>
  <h1 style="margin:10px 0 0;font-size:22px;line-height:1.3;color:${B.ink};">Before anything else, ${escapeHtml(first)} — here's your year.</h1>
  <p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:${B.muted};">
    Everyone's off for the break, offices included. While it's quiet, we put together your ${new Date().getFullYear()} EasyWay Rewind — the actual numbers behind the year you put in. It only takes a few seconds to open, and it's genuinely yours to keep, screenshot, or put on your own status.
  </p>
  ${data ? cardBlock(data, photoUrl) : noCardBlock()}
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px auto 4px;">
    <tr><td style="border-radius:10px;background:${B.orange};">
      <a href="${link}" style="display:inline-block;padding:13px 28px;font:700 14px/1 ${B.font};color:#ffffff;text-decoration:none;">See your full Rewind</a>
    </td></tr>
  </table>
  <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:${B.muted};">
    See you in the new term. Happy holidays, from everyone at EasyWay.
  </p>
</td></tr>`;

  return emailShell({
    title: "Your EasyWay Rewind is ready",
    senderName: "EasyWay German Language School",
    preheader: data
      ? `${data.hours}h in class, a ${data.streakDays}-day streak, and a style all your own.`
      : "Open your Rewind — new term, new card.",
    footer: "Replies to this address reach the office, not an automated inbox.",
    content,
  });
}
