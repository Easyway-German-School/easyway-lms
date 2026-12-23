import { EMAIL_BRAND, absoluteUrl, emailShell, escapeHtml } from "@/lib/email-brand";
import type { RewindData } from "@/lib/rewind";

/**
 * THE SHARE NUDGE — a second, different email, only for people who have not
 * shared yet.
 *
 * The holiday Wrap email reached everyone and got plenty of opens, but very
 * few of those opens turned into an actual share — the thing this whole
 * feature exists for (a card with the school's name on it, on somebody
 * else's status). Resending the same card in the same box does not fix a
 * conversion problem; it looks like a repeat. This is a different email,
 * built the way Spotify Wrapped actually gets shared: not a dashboard of
 * stats, ONE huge, flattering, personal number, stated as a fact about them
 * rather than a feature of the product — and a single tap back to the exact
 * card they already have, not a replay of the whole deck.
 *
 * ONE STAT PER PERSON, chosen for flattery over completeness: a genuinely
 * strong percentile beats a middling one, and either beats a raw count. See
 * pickHeadlineStat() below — this is the entire design decision this file
 * exists to encode, everything else is presentation.
 *
 * SOLID VIVID COLOUR, NOT A GRADIENT. Spotify's cards read as bold colour
 * because the colour is flat and saturated, not because it fades — and a
 * flat background is also the version Outlook's Word rendering engine can
 * actually show, where a CSS gradient would just fall back to grey. Loud
 * without needing anything email can't do.
 *
 * Deliberately NOT the gift-card shape from rewind-holiday-email.ts — same
 * person, same card underneath, but a repeat of that exact visual reads as
 * "you already saw this," which is the one thing a nudge cannot say.
 */

const B = EMAIL_BRAND;
const INK = "#0a0a0c";

type Palette = { bg: string; ink: string };

const STUDENT_PALETTE: Palette = { bg: "#E91E8C", ink: "#ffffff" };
const TUTOR_PALETTE: Palette = { bg: "#5B4FE8", ink: "#ffffff" };

function pick(role: RewindData["role"]): Palette {
  return role === "tutor" ? TUTOR_PALETTE : STUDENT_PALETTE;
}

function absolute(link: string, baseUrl?: string): string {
  return absoluteUrl(link, baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? "");
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

type HeadlineStat = { kicker: string; big: string; sub: string };

/**
 * The one number this email leads with. A genuinely good percentile (top
 * half or better) beats everything else — it is the exact shape of Spotify's
 * "you're in the top X%" card, the single most-shared slide they have.
 * Below that, a streak reads as effort, which flatters without needing the
 * data to be exceptional. Raw class/hour counts are the fallback for anyone
 * too new to have either — honest, still worth a sentence, never invented.
 */
function pickHeadlineStat(data: RewindData): HeadlineStat {
  const cohort = data.percentScope || (data.role === "tutor" ? "EasyWay tutors" : "your level");
  if (data.percentTop !== null && data.percentTop <= 50) {
    return {
      kicker: data.role === "tutor" ? "Your standing" : "Your standing this year",
      big: `TOP ${data.percentTop}%`,
      sub: `of ${escapeHtml(cohort)} — that's not an average year, that's a real one.`,
    };
  }
  if (data.streakDays >= 3) {
    return {
      kicker: "Your streak",
      big: `${data.streakDays} DAYS`,
      sub: `in a row. Most people don't make it past one.`,
    };
  }
  return {
    kicker: data.role === "tutor" ? "What you taught this year" : "What you showed up for",
    big: `${data.classesCount}`,
    sub: `${escapeHtml(data.classesLabel.toLowerCase())}, ${data.hours}h — a real year, not a placeholder one.`,
  };
}

export function renderRewindShareNudgeEmail({
  recipientName,
  data,
  baseUrl,
}: {
  recipientName: string | null;
  data: RewindData;
  baseUrl?: string;
}): { subject: string; html: string } {
  const p = pick(data.role);
  const first = firstName(recipientName ?? data.name);
  const stat = pickHeadlineStat(data);
  const link = absolute("/rewind?share=1", baseUrl);
  const logo = absolute("/logo-mark.png", baseUrl);

  const content = `
<tr><td style="background:${p.bg};padding:34px 24px 30px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td width="36">
      <table role="presentation" width="36" height="36" cellpadding="0" cellspacing="0" style="width:36px;height:36px;border-radius:9px;background:rgba(255,255,255,.18);">
        <tr><td align="center" valign="middle"><img src="${logo}" width="22" height="22" alt="EasyWay" style="display:block;width:22px;height:22px;border-radius:5px;" /></td></tr>
      </table>
    </td></tr>
  </table>
  <p style="margin:24px 0 0;font:800 11px/1 ${B.font};letter-spacing:.28em;text-transform:uppercase;color:rgba(255,255,255,.75);">${escapeHtml(stat.kicker)}</p>
  <h1 style="margin:14px 0 0;font:800 56px/0.95 ${B.font};color:${p.ink};letter-spacing:-.01em;">${stat.big}</h1>
  <p style="margin:16px 0 0;font:600 15px/1.55 ${B.font};color:rgba(255,255,255,.92);max-width:380px;">${escapeHtml(first)}, ${stat.sub}</p>
</td></tr>
<tr><td style="padding:26px 24px 30px;font-family:${B.font};background:${B.paper};">
  <p style="margin:0;font-size:14px;line-height:1.65;color:${B.muted};">
    Your real ${data.year} EasyWay Wrap card is still sitting there, made, nobody's seen it but you — and a few dozen
    people have already put theirs on their own status this week. Yours takes one tap, not the whole year again.
  </p>
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px auto 4px;">
    <tr><td style="border-radius:999px;background:${INK};">
      <a href="${link}" style="display:inline-block;padding:15px 34px;font:800 14px/1 ${B.font};color:#ffffff;text-decoration:none;letter-spacing:.02em;">Put it on your story &rarr;</a>
    </td></tr>
  </table>
  <p style="margin:18px 0 0;font-size:12px;line-height:1.6;color:${B.muted};text-align:center;">
    One tap takes you straight to your card, ready to share or download — no replay, no quiz.
  </p>
</td></tr>`;

  const subject = `${first}, your Wrap is still unposted`;
  const html = emailShell({
    title: subject,
    senderName: "EasyWay German Language School",
    preheader: `${stat.kicker}: ${stat.big.toLowerCase()}. ${stat.sub}`,
    footer: "Replies to this address reach the office, not an automated inbox.",
    content,
  });
  return { subject, html };
}
