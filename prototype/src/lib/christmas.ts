/**
 * Christmas, in one file: when it is on, and what changes.
 *
 * Everything seasonal asks this module, so the whole dress-up (theme, lights,
 * snow, Becca's outfit, the greeting card, the popup) takes itself down on
 * 2 January without anybody remembering to. Dates are read on a Lagos clock
 * (UTC+1, no daylight saving), wherever the server or the phone thinks it is.
 *
 * Pure: safe in the browser, on the server and in tests.
 */

const LAGOS_OFFSET_MS = 60 * 60 * 1000;

function lagosDay(now: Date): { month: number; day: number; year: number } {
  const local = new Date(now.getTime() + LAGOS_OFFSET_MS);
  return { month: local.getUTCMonth() + 1, day: local.getUTCDate(), year: local.getUTCFullYear() };
}

/** The look: 20 December to 1 January. */
export function isChristmasSeason(now: Date = new Date()): boolean {
  const { month, day } = lagosDay(now);
  return (month === 12 && day >= 20) || (month === 1 && day === 1);
}

/** Becca's popup: 24 to 28 December, so someone who logs in late still gets it. */
export function isChristmasPopupTime(now: Date = new Date()): boolean {
  const { month, day } = lagosDay(now);
  return month === 12 && day >= 24 && day <= 28;
}

/** The one-off 2026 email: Christmas Day and the day after, never later. */
export function isChristmasEmailWindow(now: Date = new Date()): boolean {
  const { year, month, day } = lagosDay(now);
  return year === 2026 && month === 12 && (day === 25 || day === 26);
}

/** The greeting on the dashboard card, which moves on as the holidays do. */
export function seasonGreeting(now: Date = new Date()): { german: string; english: string } {
  const { month, day } = lagosDay(now);
  if (month === 1) return { german: "Frohes neues Jahr", english: "Happy New Year" };
  if (day >= 27) return { german: "Schöne Feiertage", english: "Happy holidays" };
  return { german: "Frohe Weihnachten", english: "Merry Christmas" };
}

/** Which year's popup this is, so next December's is a new one. */
export function christmasPopupKey(userId: string, now: Date = new Date()): string {
  return `easyway-christmas-${lagosDay(now).year}-${userId}`;
}

/** Her Christmas outfit, for any `/mascot/becca-*.png`. See scripts/dress-becca-christmas.mjs. */
export function festiveBecca(src: string): string {
  return src.replace(/^\/mascot\/(becca-[\w-]+)\.png$/, "/mascot/xmas/$1.webp");
}

export type ChristmasWord = { word: string; say: string; meaning: string };

/** What is inside the present: one German word worth keeping. */
export const CHRISTMAS_WORDS: ChristmasWord[] = [
  { word: "Geborgenheit", say: "guh-BOR-gen-hite", meaning: "Feeling safe, warm and at home with people you love." },
  { word: "Vorfreude", say: "FOR-froy-duh", meaning: "The joy of looking forward to something good." },
  { word: "Lichterglanz", say: "LISH-ter-glants", meaning: "The glow of many lights at once, like a street in December." },
  { word: "Herzenswunsch", say: "HAIR-tsens-voonsh", meaning: "The one wish closest to your heart." },
  { word: "Zusammenhalt", say: "tsoo-ZAH-men-halt", meaning: "Sticking together, whatever comes." },
  { word: "Sternstunde", say: "SHTAIRN-shtoon-duh", meaning: "A shining moment you never forget." },
];

function hashOf(seed: string): number {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

export function christmasWordFor(seed: string): ChristmasWord {
  return CHRISTMAS_WORDS[hashOf(seed) % CHRISTMAS_WORDS.length];
}

/**
 * The Beccas somebody can put on their card. `height` is how tall she stands
 * on it, and `bottom` where that ends: the half-length poses are cut off flat,
 * so they stand deeper in the snow to hide it.
 */
export type CardPose = { id: string; label: string; src: string; height: number; bottom: number };

export const CARD_POSES: CardPose[] = [
  { id: "dancing", label: "Dancing", src: "/mascot/xmas/becca-celebrating.webp", height: 900, bottom: 1616 },
  { id: "rocking", label: "Rock on", src: "/mascot/xmas/becca-cocky-bust.webp", height: 880, bottom: 1640 },
  { id: "waving", label: "Waving", src: "/mascot/xmas/becca-bust.webp", height: 850, bottom: 1640 },
  { id: "cool", label: "Arms crossed", src: "/mascot/xmas/becca-presenting-bust.webp", height: 920, bottom: 1650 },
];

/** Where they start. Spread across people, so a WhatsApp feed is not one picture over and over. */
export function cardPoseFor(seed: string): CardPose {
  return CARD_POSES[hashOf(`pose-${seed}`) % CARD_POSES.length];
}

/** The name on the card. Shouted signups ("JASON") are calmed down, since people post this. */
export function christmasCardName(fullName?: string | null): string {
  const first = fullName?.trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("@")) return "";
  const shouted = first.length > 2 && first === first.toUpperCase();
  const calm = shouted ? first.toLowerCase().replace(/(^|[-'])(\p{L})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase()) : first;
  return calm.charAt(0).toUpperCase() + calm.slice(1);
}
