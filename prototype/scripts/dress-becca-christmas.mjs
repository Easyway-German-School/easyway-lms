/**
 * Dresses Becca for Christmas: red dress, plush Santa hat.
 *
 *   node scripts/dress-becca-christmas.mjs [contact-sheet.jpg]
 *
 * Reads public/mascot/becca-*.png, writes public/mascot/xmas/*.webp under the
 * same names, so src/lib/christmas.ts can swap one path for the other. The
 * originals are never touched. Each pose needs four numbers for the hat: the
 * centre of its fur band, its width, its tilt. `face` is the ellipse left
 * alone by the recolour, because her eyeshadow and lips are the same pink as
 * the dress.
 */
import sharp from "sharp";

const SRC = "public/mascot/";
const OUT = "public/mascot/xmas/";

const POSES = {
  "becca-bust": { hat: [262, 58, 262, -3], face: [272, 180, 92, 100] },
  "becca-celebrating-bust": { hat: [266, 50, 215, -8], face: [275, 128, 72, 84] },
  "becca-celebrating": { hat: [266, 50, 215, -8], face: [275, 128, 72, 84] },
  "becca-cocky-bust": { hat: [270, 50, 215, -4], face: [300, 128, 82, 84] },
  "becca-concerned-bust": { hat: [300, 80, 420, 2], face: [306, 285, 158, 175] },
  "becca-pointing-left-bust": { hat: [408, 52, 235, 8], face: [385, 145, 88, 92] },
  "becca-pointing-right-bust": { hat: [180, 50, 232, -8], face: [205, 140, 88, 92] },
  "becca-presenting-bust": { hat: [195, 60, 225, -6], face: [212, 150, 88, 95] },
  "becca-stop-bust": { hat: [222, 52, 205, 3], face: [222, 130, 80, 84] },
  "becca-thinking-bust": { hat: [300, 82, 420, 4], face: [300, 285, 165, 170] },
  "becca-tired-bust": { hat: [245, 60, 225, -10], face: [262, 130, 85, 90], erase: [0, 0, 150, 105] },
};

/** Plush Santa hat. Band centred on 0,0 and 200 wide; the caller scales it. */
const hat = (cx, cy, w, tilt, W, H) => {
  const flip = tilt > 0 ? -1 : 1; // the tip falls away from the lean
  const s = w / 200;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <linearGradient id="r" x1="0" y1="0" x2="1" y2="0.35">
      <stop offset="0" stop-color="#8e0d1c"/><stop offset=".28" stop-color="#d81f33"/>
      <stop offset=".5" stop-color="#f0384b"/><stop offset=".78" stop-color="#c41529"/><stop offset="1" stop-color="#7d0a18"/>
    </linearGradient>
    <linearGradient id="r2" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#e02c40"/><stop offset=".55" stop-color="#c0162a"/><stop offset="1" stop-color="#86091a"/>
    </linearGradient>
    <linearGradient id="f" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#f7f3f1"/><stop offset="1" stop-color="#bdb2b4"/>
    </linearGradient>
    <radialGradient id="p" cx=".38" cy=".3" r=".8">
      <stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#f4efed"/><stop offset="1" stop-color="#bfb5b6"/>
    </radialGradient>
    <filter id="fur" x="-20%" y="-40%" width="140%" height="180%">
      <feTurbulence type="fractalNoise" baseFrequency="0.22" numOctaves="2" seed="7" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="10.8" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feGaussianBlur in="d" stdDeviation="0.85"/>
    </filter>
    <filter id="b" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="b2" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3.4"/></filter>
  </defs>
  <g transform="translate(${cx} ${cy}) rotate(${tilt}) scale(${s * flip} ${s})">
    <!-- contact shadow on her hair -->
    <path d="M-98 14 Q0 -8 98 14 L96 34 Q0 14 -96 34Z" fill="#120507" opacity=".55" filter="url(#b)"/>
    <!-- the cone -->
    <path d="M-90 2 C-88 -46 -56 -100 -2 -108 C44 -114 84 -92 102 -56 C108 -40 96 -24 90 2 Q0 -26 -90 2Z" fill="url(#r)"/>
    <path d="M-60 -18 C-54 -58 -32 -84 -4 -94" stroke="#ff8a95" stroke-width="10" fill="none" opacity=".5" filter="url(#b)"/>
    <path d="M30 -16 C40 -36 40 -56 24 -78" stroke="#6d0715" stroke-width="9" fill="none" opacity=".45" filter="url(#b)"/>
    <!-- fur band, curved round her head -->
    <path d="M-102 6 C-106 -12 -96 -20 -86 -22 Q0 -48 86 -22 C96 -20 106 -12 102 6 C102 20 94 26 84 23 Q0 -2 -84 23 C-94 26 -102 20 -102 6Z" fill="url(#f)" filter="url(#fur)"/>
    <!-- the tip, folded over the band and hanging beside her face -->
    <path d="M20 -106 C62 -112 104 -84 118 -40 C125 -14 126 6 122 24 L102 24 C100 2 92 -20 74 -36 C58 -52 40 -76 20 -106Z" fill="#1a0307" opacity=".5" filter="url(#b)"/>
    <path d="M-2 -108 C56 -118 108 -88 122 -40 C129 -14 130 8 126 28 L106 28 C105 4 96 -16 78 -34 C58 -54 34 -84 -2 -108Z" fill="url(#r2)"/>
    <path d="M36 -103 C72 -98 100 -74 112 -34 C116 -18 118 -6 118 8" stroke="#ff8a95" stroke-width="6" fill="none" opacity=".6" filter="url(#b2)"/>
    <path d="M84 -40 C72 -58 52 -78 30 -92" stroke="#6d0715" stroke-width="5" fill="none" opacity=".5" filter="url(#b2)"/>
    <circle cx="117" cy="44" r="27" fill="#120507" opacity=".4" filter="url(#b)"/>
    <circle cx="117" cy="40" r="25" fill="url(#p)" filter="url(#fur)"/>
  </g></svg>`);
};

function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function toRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

const sheet = await Promise.all(Object.entries(POSES).map(async ([name, pose]) => {
  const { data, info } = await sharp(`${SRC}${name}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const [fx, fy, frx, fry] = pose.face;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 4;
    if (pose.erase && x >= pose.erase[0] && x < pose.erase[2] && y >= pose.erase[1] && y < pose.erase[3]) { data[i + 3] = 0; continue; }
    if (!data[i + 3] || ((x - fx) / frx) ** 2 + ((y - fy) / fry) ** 2 < 1) continue;
    const [h, s, l] = toHsl(data[i], data[i + 1], data[i + 2]);
    if (h < 305 || h > 352 || s < 0.34) continue;
    // Feather at the red end, where the dress bounces pink light onto her skin.
    const k = Math.min(1, (352 - h) / 10) * Math.min(1, (s - 0.34) / 0.14);
    const [r, g, b] = toRgb(353, Math.min(0.86, s), l * 0.74);
    data[i] += (r - data[i]) * k; data[i + 1] += (g - data[i + 1]) * k; data[i + 2] += (b - data[i + 2]) * k;
  }
  const [cx, cy, w, tilt] = pose.hat;
  const top = Math.max(0, Math.ceil(w * 0.62 - cy) + 6);
  // Room for the pom where a head already fills its frame. Both sides, so she stays centred.
  const side = Math.max(0, Math.ceil(tilt > 0 ? w * 0.8 - cx : cx + w * 0.8 - info.width));
  const W = info.width + side * 2, H = info.height + top;
  const body = await sharp(data, { raw: info }).png().toBuffer();
  const out = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: body, left: side, top }, { input: hat(cx + side, cy + top, w, tilt, W, H), left: 0, top: 0 }])
    .png().toBuffer();
  await sharp(out).webp({ quality: 88, alphaQuality: 95 }).toFile(`${OUT}${name}.webp`);
  // Email clients cannot be trusted with webp.
  if (name === "becca-celebrating-bust") await sharp(out).png({ palette: true, quality: 92 }).toFile(`${OUT}${name}.png`);
  return out;
}));

if (process.argv[2]) {
  const S = 380;
  const cells = await Promise.all(sheet.map((b) => sharp(b).resize(S, S, { fit: "contain", background: "#e9edf0" }).flatten({ background: "#e9edf0" }).toBuffer()));
  await sharp({ create: { width: S * 4, height: S * 3, channels: 3, background: "#fff" } })
    .composite(cells.map((input, i) => ({ input, left: (i % 4) * S, top: Math.floor(i / 4) * S }))).jpeg({ quality: 90 }).toFile(process.argv[2]);
}

/* The picture at the top of the Christmas email: Becca on a snowy night. */
{
  const W = 1120, H = 640;
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 70 }, () => `<circle cx="${rnd() * W}" cy="${rnd() * 380}" r="${0.8 + rnd() * 1.8}" fill="#fff" opacity="${0.3 + rnd() * 0.6}"/>`).join("");
  const flakes = Array.from({ length: 80 }, () => {
    const x = rnd() * W, y = rnd() * H, r = 2 + rnd() * 5, o = 0.35 + rnd() * 0.5;
    if (x > 370 && x < 730 && y > 70 && y < 580) return ""; // never on her face
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity="${o}"/>`;
  }).join("");
  const fir = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M0-54 14-30H7L20-10H10L25 12H-25L-10-10H-20L-7-30H-14Z" fill="#0A3527"/><path d="M0-54 14-30Q5-36 0-31-5-36-14-30Z" fill="#EAF4F4" opacity=".9"/></g>`;
  const bulbs = Array.from({ length: 15 }, (_, i) => {
    const x = 40 + i * 74, y = 14 + Math.abs(Math.sin((i + 0.5) * 1.05)) * 26, c = ["#E5384C", "#F6C453", "#2FAE7B"][i % 3];
    return `<circle cx="${x}" cy="${y + 12}" r="26" fill="${c}" opacity=".25"/><ellipse cx="${x}" cy="${y + 12}" rx="9" ry="13" fill="${c}"/><ellipse cx="${x - 3}" cy="${y + 7}" rx="2.500" ry="4" fill="#fff" opacity=".85"/>`;
  }).join("");
  const wire = `<path d="M0 6${Array.from({ length: 5 }, (_, i) => `Q${112 + i * 224} 64 ${224 + i * 224} 6`).join("")}" fill="none" stroke="#2F5F4F" stroke-width="3"/>`;
  const svg = (inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${inner}</svg>`);
  const back = svg(`<defs><linearGradient id="s" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#06231B"/><stop offset=".6" stop-color="#0B4030"/><stop offset="1" stop-color="#16705A"/></linearGradient>
    <radialGradient id="g"><stop offset="0" stop-color="#F6D58B" stop-opacity=".55"/><stop offset="1" stop-color="#F6D58B" stop-opacity="0"/></radialGradient>
    <radialGradient id="q"><stop offset="0" stop-color="#C8192E" stop-opacity=".5"/><stop offset="1" stop-color="#C8192E" stop-opacity="0"/></radialGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#s)"/><ellipse cx="980" cy="40" rx="460" ry="330" fill="url(#q)"/>${stars}<circle cx="560" cy="330" r="330" fill="url(#g)"/>
    <path d="M0 440C210 330 400 410 590 380S960 300 1120 390V640H0Z" fill="#1C5B49"/>${fir(110, 462, 2.6)}${fir(215, 480, 1.7)}${fir(905, 460, 2.2)}${fir(1010, 470, 2.900)}${fir(300, 470, 1.1)}
    <path d="M0 500C190 430 390 510 600 470S980 440 1120 490V640H0Z" fill="#CFE3E6"/>`);
  const front = svg(`<path d="M0 575C250 520 500 590 740 556S1020 552 1120 570V640H0Z" fill="#fff"/>${flakes}${wire}${bulbs}`);
  const becca = await sharp(`${OUT}becca-celebrating-bust.png`).resize({ height: 540 }).toBuffer({ resolveWithObject: true });
  await sharp(back)
    .composite([{ input: becca.data, left: Math.round((W - becca.info.width) / 2), top: 58 }, { input: front, left: 0, top: 0 }])
    .jpeg({ quality: 84, mozjpeg: true }).toFile(`${OUT}email-hero.jpg`);
}
