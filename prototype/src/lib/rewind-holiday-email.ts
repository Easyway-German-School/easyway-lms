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
 *
 * FESTIVE PALETTE IS LOCAL TO THIS FILE, not folded into EMAIL_BRAND — every
 * other transactional email (receipts, tuition reminders) keeps the plain
 * teal/orange shell. Only this one seasonal send gets the gold/charcoal
 * dress-up, and only inside the content it supplies to emailShell().
 */

const B = EMAIL_BRAND;
const GOLD = "#D4AF37";
const GOLD_SOFT = "rgba(212,175,55,.55)";
const CHARCOAL = "#0a0a0c";
const CHARCOAL_RAISED = "#151518";
const CREAM = "#FAF6EC";

function absolute(link: string, baseUrl?: string): string {
  return absoluteUrl(link, baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? "");
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** A thin strip of evenly spaced gold ornament glyphs — texture, not clutter. */
function ornamentRule(): string {
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  <tr><td align="center" style="padding:2px 0 0;font:400 11px/1 ${B.font};letter-spacing:10px;color:${GOLD_SOFT};">
    &#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;
  </td></tr>
</table>`;
}

/**
 * The card itself, as an email-safe table. Photo if we have one, otherwise
 * the same initial-in-a-circle the live card falls back to. No icon glyphs —
 * this codebase draws icons as inline SVG components, which an email client
 * cannot render; the archetype carries its label and line instead.
 *
 * Dressed as a gift-card/ticket: a 1px gold foil edge (an outer gold table
 * with a 1px pad around a charcoal inner one), a gold ring on the avatar, and
 * gold-on-charcoal numerals instead of plain white.
 */
function cardBlock(data: RewindData, photoUrl: string | null): string {
  const avatar = photoUrl
    ? `<img src="${escapeHtml(photoUrl)}" width="76" height="76" alt="" style="display:block;width:76px;height:76px;border-radius:50%;object-fit:cover;border:3px solid ${GOLD};" />`
    : `<table role="presentation" width="76" height="76" cellpadding="0" cellspacing="0" style="width:76px;height:76px;border-radius:50%;background:${B.teal};border:3px solid ${GOLD};"><tr><td align="center" valign="middle" style="font:700 28px/70px ${B.font};color:#ffffff;">${escapeHtml(data.initial)}</td></tr></table>`;

  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:${GOLD};border-radius:18px;">
  <tr><td style="padding:1px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CHARCOAL};border-radius:17px;">
      <tr><td style="padding:30px 26px;">

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td align="center" style="padding-bottom:14px;font:400 10px/1 ${B.font};letter-spacing:6px;color:${GOLD_SOFT};">&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;</td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td width="76">${avatar}</td>
            <td style="padding-left:16px;" valign="middle">
              <p style="margin:0;font:700 11px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${GOLD};">EasyWay Rewind &middot; ${data.year}</p>
              <p style="margin:5px 0 0;font:700 20px/1.3 ${B.font};color:${CREAM};">${escapeHtml(data.name)}</p>
            </td>
          </tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;">
          <tr>
            <td align="center" style="padding:0 6px;">
              <p style="margin:0;font:800 42px/1 ${B.font};color:${GOLD};">${data.hours}<span style="font-size:16px;">h</span></p>
              <p style="margin:6px 0 0;font:600 11px/1.3 ${B.font};color:rgba(250,246,236,.6);">${data.role === "tutor" ? "delivered" : "in class"}</p>
            </td>
            <td align="center" style="padding:0 6px;border-left:1px solid rgba(212,175,55,.25);border-right:1px solid rgba(212,175,55,.25);">
              <p style="margin:0;font:800 42px/1 ${B.font};color:${GOLD};">${data.classesCount}</p>
              <p style="margin:6px 0 0;font:600 11px/1.3 ${B.font};color:rgba(250,246,236,.6);">${escapeHtml(data.classesLabel)}</p>
            </td>
            <td align="center" style="padding:0 6px;">
              <p style="margin:0;font:800 42px/1 ${B.font};color:${GOLD};">${data.streakDays}</p>
              <p style="margin:6px 0 0;font:600 11px/1.3 ${B.font};color:rgba(250,246,236,.6);">day streak</p>
            </td>
          </tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;">
          <tr><td style="border-top:1px solid rgba(212,175,55,.25);padding-top:20px;">
            <p style="margin:0;font:700 10px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${GOLD};">Your style</p>
            <p style="margin:7px 0 0;font:700 18px/1.3 ${B.font};color:${CREAM};">${escapeHtml(data.archetype.label)}</p>
            <p style="margin:5px 0 0;font:400 13px/1.5 ${B.font};color:rgba(250,246,236,.65);">${escapeHtml(data.archetype.line)}</p>
          </td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td align="center" style="padding-top:18px;font:400 10px/1 ${B.font};letter-spacing:6px;color:${GOLD_SOFT};">&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;</td></tr>
        </table>

      </td></tr>
    </table>
  </td></tr>
</table>`;
}

/** For anybody with no real year to show yet — still warm, no awkward zeros. */
function noCardBlock(): string {
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:${GOLD};border-radius:18px;">
  <tr><td style="padding:1px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CHARCOAL};border-radius:17px;">
      <tr><td style="padding:32px 26px;text-align:center;">
        <p style="margin:0;font:700 11px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${GOLD};">EasyWay Rewind</p>
        <p style="margin:12px 0 0;font:700 19px/1.4 ${B.font};color:${CREAM};">Yours is still being written.</p>
        <p style="margin:9px 0 0;font:400 13px/1.6 ${B.font};color:rgba(250,246,236,.65);">Open it anyway — new term, new card, and you'll be one of the first to see what it looks like once classes start adding up.</p>
      </td></tr>
    </table>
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
  const logo = absolute("/logo-mark.png", baseUrl);

  const content = `
<tr><td style="background:${CHARCOAL};padding:34px 24px 26px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center">
      <img src="${logo}" width="40" height="40" alt="EasyWay" style="display:block;width:40px;height:40px;border-radius:10px;" />
      <p style="margin:14px 0 0;font:700 11px/1 ${B.font};letter-spacing:.3em;text-transform:uppercase;color:${GOLD};">Happy Holidays</p>
    </td></tr>
  </table>
  ${ornamentRule()}
  <h1 style="margin:16px 0 0;font:700 24px/1.35 ${B.font};color:${CREAM};text-align:center;">Before anything else,<br/>${escapeHtml(first)} — here's your year.</h1>
</td></tr>
<tr><td style="padding:24px 24px 8px;font-family:${B.font};background:${B.paper};">
  <p style="margin:0;font-size:14px;line-height:1.6;color:${B.muted};">
    Everyone's off for the break, offices included. While it's quiet, we put together your ${new Date().getFullYear()} EasyWay Rewind — the actual numbers behind the year you put in. It only takes a few seconds to open, and it's genuinely yours to keep, screenshot, or put on your own status.
  </p>
  ${data ? cardBlock(data, photoUrl) : noCardBlock()}
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px auto 4px;">
    <tr><td style="border-radius:10px;background:${B.orange};box-shadow:0 2px 0 rgba(0,0,0,.08);">
      <a href="${link}" style="display:inline-block;padding:14px 30px;font:700 14px/1 ${B.font};color:#ffffff;text-decoration:none;letter-spacing:.02em;">See your full Rewind &rarr;</a>
    </td></tr>
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;">
    <tr><td align="center" style="font:400 10px/1 ${B.font};letter-spacing:6px;color:${GOLD_SOFT};">&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;</td></tr>
  </table>
  <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:${B.muted};text-align:center;">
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
