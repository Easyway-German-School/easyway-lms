import { EMAIL_BRAND, absoluteUrl, emailShell, escapeHtml } from "@/lib/email-brand";
import type { RewindData } from "@/lib/rewind";

/**
 * THE HOLIDAY WRAP EMAIL.
 *
 * Why this exists: the feature launched two weeks ago behind a tap-to-unlock
 * word game, reachable only by finding /rewind yourself, and in two weeks not
 * one person had reached their card. The fix isn't a better game — it's not
 * making people find it at all. The school just closed for the year, which is
 * exactly the moment an inbox has room for a "here's your year" email instead
 * of competing with class reminders and payment notices. This is that email,
 * one per person, their own real numbers.
 *
 * "WRAP", not "Rewind", in every word a person actually reads — the Spotify
 * Wrapped comparison is the whole pitch, so the copy says it outright. The
 * underlying route (/rewind), model (RewindEvent), component names and
 * notification `kind` string all stay as they are: those are addresses
 * already baked into sent links, stored analytics rows and dedupe keys, and
 * renaming them is a data migration, not a copy change. Nobody reads a
 * notification kind string.
 *
 * TWO PALETTES, ONE STRUCTURE. Students get the playful gold/orange
 * gift-card-and-streak treatment — that's the Wrapped-style gamification this
 * campaign is built around. Tutors get the same card shape but a cooler
 * teal/silver dress and copy that thanks them for the year they gave their
 * students, instead of congratulating them on a streak — a tutor isn't
 * chasing a streak, so the student's gamified tone would read as tone-deaf
 * applied to staff. `pick(data.role)` is the only branch point; everything
 * below just reads from whichever palette it resolves to.
 *
 * TABLE LAYOUT, INLINE STYLES, NO WEBFONTS — same constraint as every other
 * template in email-brand.ts: Outlook's Word engine, no flexbox, no grid.
 * This is a parallel hand-built rendering of what RewindPosterCard draws in
 * the browser, not a shared component — an email can't run React or
 * framer-motion, so the two are kept in sync by eye, not by code.
 *
 * BOTH PALETTES ARE LOCAL TO THIS FILE, not folded into EMAIL_BRAND — every
 * other transactional email (receipts, tuition reminders) keeps the plain
 * teal/orange shell. Only this one seasonal send gets the dress-up, and only
 * inside the content it supplies to emailShell().
 */

const B = EMAIL_BRAND;
const CHARCOAL = "#0a0a0c";
const CREAM = "#FAF6EC";

type Palette = {
  accent: string;
  accentSoft: string;
  statColors: { hours: string; classes: string; streak: string };
  eyebrow: string;
  badgeLabel: string;
  heroLine: string;
  bodyCopy: (year: number) => string;
};

const STUDENT_PALETTE: Palette = {
  accent: "#D4AF37",
  accentSoft: "rgba(212,175,55,.55)",
  statColors: { hours: "#FF8A3D", classes: "#36C2C6", streak: "#D4AF37" },
  eyebrow: "Happy Holidays",
  badgeLabel: "&#9733; Badge unlocked",
  heroLine: "here's your Wrap.",
  bodyCopy: (year) =>
    `Everyone's off for the break, offices included. While it's quiet, Becca put together your ${year} EasyWay Wrap — the actual numbers behind the year you put in, Spotify-Wrapped style. It only takes a few seconds to open, and it's genuinely yours to keep, screenshot, or put on your own status.`,
};

/** Cooler, quieter dress for staff — thanks, not a streak to keep up. */
const TUTOR_PALETTE: Palette = {
  accent: "#7FD8DC",
  accentSoft: "rgba(127,216,220,.5)",
  statColors: { hours: "#7FD8DC", classes: "#C9D6DC", streak: "#5FB8BE" },
  eyebrow: "With Thanks",
  badgeLabel: "&#10022; Your teaching style",
  heroLine: "here's the year you gave your students.",
  bodyCopy: (year) =>
    `Everyone's off for the break, offices included. While it's quiet, Becca put together your ${year} EasyWay Wrap — what your students got from the hours you put in this year. It only takes a few seconds to open, and it's genuinely yours to keep.`,
};

function pick(role: RewindData["role"]): Palette {
  return role === "tutor" ? TUTOR_PALETTE : STUDENT_PALETTE;
}

function absolute(link: string, baseUrl?: string): string {
  return absoluteUrl(link, baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? "");
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** A thin strip of evenly spaced ornament glyphs — texture, not clutter. */
function ornamentRule(p: Palette): string {
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  <tr><td align="center" style="padding:2px 0 0;font:400 11px/1 ${B.font};letter-spacing:10px;color:${p.accentSoft};">
    &#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;
  </td></tr>
</table>`;
}

/** One stat, drawn as a small game-y "level chip" instead of a plain caption. */
function statChip(value: string, label: string, color: string): string {
  return `
<p style="margin:0;font:800 42px/1 ${B.font};color:${color};">${value}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px auto 0;">
  <tr><td style="padding:3px 9px;border-radius:999px;background:${color}22;">
    <span style="font:800 10px/1.3 ${B.font};letter-spacing:.08em;text-transform:uppercase;color:${color};">${escapeHtml(label)}</span>
  </td></tr>
</table>`;
}

/**
 * The card itself, as an email-safe table. Photo if we have one, otherwise
 * the same initial-in-a-circle the live card falls back to. No icon glyphs —
 * this codebase draws icons as inline SVG components, which an email client
 * cannot render; the archetype carries its label and line instead.
 *
 * Dressed as a gift-card/ticket: a 1px foil edge (an outer coloured table with
 * a 1px pad around a charcoal inner one), in whichever palette the role
 * picked. The ring around the photo is the student's OWN avatar colour when
 * we have one (src/lib/avatar.ts — every student has one, picked or the
 * stable default), the palette accent otherwise — tutors always get the
 * accent ring, since they have no avatar system.
 */
function cardBlock(data: RewindData, photoUrl: string | null, avatarColor: string | null, p: Palette): string {
  const ring = avatarColor ?? p.accent;
  const avatar = photoUrl
    ? `<img src="${escapeHtml(photoUrl)}" width="76" height="76" alt="" style="display:block;width:76px;height:76px;border-radius:50%;object-fit:cover;border:3px solid ${ring};" />`
    : `<table role="presentation" width="76" height="76" cellpadding="0" cellspacing="0" style="width:76px;height:76px;border-radius:50%;background:${B.teal};border:3px solid ${ring};"><tr><td align="center" valign="middle" style="font:700 28px/70px ${B.font};color:#ffffff;">${escapeHtml(data.initial)}</td></tr></table>`;

  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:${p.accent};border-radius:18px;">
  <tr><td style="padding:1px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CHARCOAL};border-radius:17px;">
      <tr><td style="padding:30px 26px;">

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td align="center" style="padding-bottom:14px;font:400 10px/1 ${B.font};letter-spacing:6px;color:${p.accentSoft};">&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;</td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td width="76">${avatar}</td>
            <td style="padding-left:16px;" valign="middle">
              <p style="margin:0;font:700 11px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${p.accent};">EasyWay Wrap &middot; ${data.year}</p>
              <p style="margin:5px 0 0;font:700 20px/1.3 ${B.font};color:${CREAM};">${escapeHtml(data.name)}</p>
            </td>
          </tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:26px;">
          <tr>
            <td align="center" style="padding:0 6px;">${statChip(`${data.hours}h`, data.role === "tutor" ? "delivered" : "in class", p.statColors.hours)}</td>
            <td align="center" style="padding:0 6px;border-left:1px solid ${p.accentSoft};border-right:1px solid ${p.accentSoft};">${statChip(String(data.classesCount), data.classesLabel, p.statColors.classes)}</td>
            <td align="center" style="padding:0 6px;">${statChip(String(data.streakDays), "day streak", p.statColors.streak)}</td>
          </tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:26px;">
          <tr><td style="border-top:1px solid ${p.accentSoft};padding-top:20px;" align="center">
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr><td style="padding:4px 12px;border-radius:999px;border:1px solid ${p.accentSoft};">
                <span style="font:800 10px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${p.accent};">${p.badgeLabel}</span>
              </td></tr>
            </table>
            <p style="margin:10px 0 0;font:700 19px/1.3 ${B.font};color:${CREAM};">${escapeHtml(data.archetype.label)}</p>
            <p style="margin:5px 0 0;font:400 13px/1.5 ${B.font};color:rgba(250,246,236,.65);">${escapeHtml(data.archetype.line)}</p>
          </td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td align="center" style="padding-top:18px;font:400 10px/1 ${B.font};letter-spacing:6px;color:${p.accentSoft};">&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;</td></tr>
        </table>

      </td></tr>
    </table>
  </td></tr>
</table>`;
}

/** For anybody with no real year to show yet — still warm, no awkward zeros. */
function noCardBlock(p: Palette): string {
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:${p.accent};border-radius:18px;">
  <tr><td style="padding:1px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CHARCOAL};border-radius:17px;">
      <tr><td style="padding:32px 26px;text-align:center;">
        <p style="margin:0;font:700 11px/1.3 ${B.font};letter-spacing:.14em;text-transform:uppercase;color:${p.accent};">EasyWay Wrap</p>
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
  avatarColor = null,
  role = "student",
  baseUrl,
}: {
  recipientName: string | null;
  /** Null for anyone with no real Wrap data yet (brand new, or opted out of analytics). */
  data: RewindData | null;
  photoUrl: string | null;
  /** The student's own avatar colour (src/lib/avatar.ts). Null for tutors, or if unavailable. */
  avatarColor?: string | null;
  /** Which palette/copy to use when `data` is null and there's no role to read it from. */
  role?: RewindData["role"];
  baseUrl?: string;
}): string {
  const p = pick(data?.role ?? role);
  const first = firstName(recipientName ?? data?.name ?? "there");
  const link = absolute("/rewind", baseUrl);
  const logo = absolute("/logo-mark.png", baseUrl);
  const becca = absolute("/mascot/becca-celebrating-bust.png", baseUrl);

  const content = `
<tr><td style="background:${CHARCOAL};padding:30px 24px 24px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td width="40">
        <img src="${logo}" width="40" height="40" alt="EasyWay" style="display:block;width:40px;height:40px;border-radius:10px;" />
      </td>
      <td align="right">
        <img src="${becca}" width="52" alt="Becca" style="display:block;width:52px;height:auto;" />
      </td>
    </tr>
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center" style="padding-top:6px;">
      <p style="margin:0;font:700 11px/1 ${B.font};letter-spacing:.3em;text-transform:uppercase;color:${p.accent};">${p.eyebrow}</p>
    </td></tr>
  </table>
  ${ornamentRule(p)}
  <h1 style="margin:16px 0 0;font:700 24px/1.35 ${B.font};color:${CREAM};text-align:center;">Before anything else,<br/>${escapeHtml(first)} — ${p.heroLine}</h1>
</td></tr>
<tr><td style="padding:24px 24px 8px;font-family:${B.font};background:${B.paper};">
  <p style="margin:0;font-size:14px;line-height:1.6;color:${B.muted};">
    ${p.bodyCopy(new Date().getFullYear())}
  </p>
  ${data ? cardBlock(data, photoUrl, avatarColor, p) : noCardBlock(p)}
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px auto 4px;">
    <tr><td style="border-radius:10px;background:${B.orange};box-shadow:0 2px 0 rgba(0,0,0,.08);">
      <a href="${link}" style="display:inline-block;padding:14px 30px;font:700 14px/1 ${B.font};color:#ffffff;text-decoration:none;letter-spacing:.02em;">See your full Wrap &rarr;</a>
    </td></tr>
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;">
    <tr><td align="center" style="font:400 10px/1 ${B.font};letter-spacing:6px;color:${p.accentSoft};">&#10022;&nbsp;&nbsp;&#10022;&nbsp;&nbsp;&#10022;</td></tr>
  </table>
  <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:${B.muted};text-align:center;">
    See you in the new term. Happy holidays, from everyone at EasyWay.
  </p>
</td></tr>`;

  return emailShell({
    title: "Your EasyWay Wrap is ready",
    senderName: "EasyWay German Language School",
    preheader: data
      ? `${data.hours}h, a ${data.streakDays}-day streak, and a style all your own.`
      : "Open your Wrap — new term, new card.",
    footer: "Replies to this address reach the office, not an automated inbox.",
    content,
  });
}
