import { christmasCardName, christmasWordFor, seasonGreeting, type CardPose } from "@/lib/christmas";

/**
 * THE PRESENT: a 1080x1920 Christmas card with the person's own name, sized
 * for a WhatsApp status.
 *
 * Drawn on a canvas on their own phone, not by an image route: a thousand
 * people opening it on Christmas Day costs the server two cached pictures, and
 * the file is ready the moment they tap Share. Browser only.
 */

const W = 1080;
const H = 1920;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${src}`));
    image.src = src;
  });
}

export async function drawChristmasCard(who: string, fullName: string | null | undefined, pose: CardPose): Promise<File> {
  const [becca, logo] = await Promise.all([loadImage(pose.src), loadImage("/logo-mark.png")]);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");

  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const centred = (text: string, y: number, size: number, weight: number, colour: string, maxWidth = 940) => {
    ctx.font = `${weight} ${size}px ${family}`;
    const width = ctx.measureText(text).width;
    if (width > maxWidth) ctx.font = `${weight} ${Math.floor((size * maxWidth) / width)}px ${family}`;
    ctx.fillStyle = colour;
    ctx.textAlign = "center";
    ctx.fillText(text, W / 2, y);
  };
  const glow = (x: number, y: number, r: number, colour: string) => {
    const light = ctx.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, colour);
    light.addColorStop(1, colour.replace(/[\d.]+\)$/, "0)"));
    ctx.fillStyle = light;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const dot = (x: number, y: number, r: number, colour: string) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };

  // Night sky.
  const sky = ctx.createLinearGradient(0, 0, 260, H);
  sky.addColorStop(0, "#06231B");
  sky.addColorStop(0.6, "#0B4030");
  sky.addColorStop(1, "#13604A");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  glow(980, 60, 760, "rgba(200,25,46,0.5)");
  glow(W / 2, 1080, 520, "rgba(246,213,139,0.42)");

  // Snow. Scattered, but from a fixed seed, so a card looks the same each time it is opened.
  let seed = 25122026;
  const scatter = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) {
    dot(scatter() * W, 130 + scatter() * 1330, 2 + scatter() * 5, `rgba(255,255,255,${0.2 + scatter() * 0.5})`);
  }

  // Fairy lights.
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let x = 0; x < W; x += 216) {
    ctx.moveTo(x, 26);
    ctx.quadraticCurveTo(x + 108, 110, x + 216, 26);
  }
  ctx.stroke();
  const bulbs = ["246,213,139", "229,56,76", "255,255,255", "79,190,140"];
  for (let i = 0; i < 20; i++) {
    const t = ((i % 4) + 0.5) / 4;
    const x = Math.floor(i / 4) * 216 + t * 216;
    const y = 26 + 2 * t * (1 - t) * 84 + 12;
    glow(x, y, 46, `rgba(${bulbs[i % 4]},0.55)`);
    dot(x, y, 11, `rgb(${bulbs[i % 4]})`);
  }

  // The greeting.
  const { german, english } = seasonGreeting();
  const words = german.split(" ");
  const last = words.pop() ?? "";
  const name = christmasCardName(fullName);
  centred(words.join(" "), 330, 152, 800, "#ffffff");
  centred(last, 480, 152, 800, "#ffffff");
  centred(name ? `${english} from` : english, 578, 46, 500, "rgba(255,255,255,0.86)");
  if (name) centred(name, 688, 104, 800, "#F6D58B");

  // Hills behind Becca, a drift in front of her feet. Same shapes as SnowScene.
  const shape = (path: string, colour: string, x: number, y: number, sx: number, sy = sx) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    ctx.fillStyle = colour;
    ctx.fill(new Path2D(path));
    ctx.restore();
  };
  shape("M0 104C90 66 170 92 250 84S410 58 480 88V260H0Z", "#1C5B49", 0, 1230, 2.25);
  for (const [x, y, s] of [[110, 1490, 3.4], [232, 1530, 2.3], [850, 1500, 2.5], [985, 1500, 3.8]]) {
    shape("M0-54 14-30H7L20-10H10L25 12H-25L-10-10H-20L-7-30H-14Z", "#0B3A2C", x, y, s);
    shape("M0-54 14-30Q5-36 0-31-5-36-14-30Z", "rgba(234,244,244,0.85)", x, y, s);
  }
  shape("M0 124C80 96 170 126 260 112S420 104 480 118V360H0Z", "#DCEBEE", 0, 1250, 2.25);
  const beccaWidth = (pose.height * becca.naturalWidth) / becca.naturalHeight;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(becca, (W - beccaWidth) / 2, pose.bottom - pose.height, beccaWidth, pose.height);
  shape("M0 18C90 2 190 24 290 12S420 6 480 16V240H0Z", "#ffffff", 0, 1540, 2.25);

  // Their word, written on the snow.
  const gift = christmasWordFor(who);
  centred(gift.word, 1688, 80, 800, "#B3172B");
  centred(gift.meaning, 1742, 35, 500, "#33443E", 980);

  // Signed by the school.
  ctx.font = `700 34px ${family}`;
  const school = "Easyway German School";
  const textWidth = ctx.measureText(school).width;
  const left = (W - textWidth - 66) / 2;
  ctx.drawImage(logo, left, 1796, 50, 50);
  ctx.textAlign = "left";
  ctx.fillStyle = "#0F6B4A";
  ctx.fillText(school, left + 66, 1833);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error("Could not make the picture");
  return new File([blob], "easyway-christmas-card.jpg", { type: "image/jpeg" });
}
