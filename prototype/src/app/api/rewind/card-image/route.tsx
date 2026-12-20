import { ImageResponse } from "next/og";
import { requireAuthSession } from "@/lib/auth";
import { getRewindData } from "@/lib/rewind";
import { mosaicDataUri } from "@/lib/rewind-mosaic";

/**
 * THE ACTUAL SHAREABLE FILE — not a caption, a PNG.
 *
 * The in-app share step (RewindExperience's ShareCard) only ever offered
 * navigator.share() with a text caption, or copy-to-clipboard — there was
 * never a real image to post, which is a plausible reason the original
 * Rewind reached zero shares in two weeks: there was nothing to actually
 * attach to a status. This renders the SAME real data getRewindData returns
 * (including the already-vetted photo/avatar colour — see rewind.ts and
 * photo-quality.ts; nothing here re-checks a photo) as a real 1080x1920 PNG,
 * via next/og's ImageResponse — bundled with Next.js already, no new
 * dependency, no new disk to find for it.
 *
 * Self-service only: a user can only ever generate their OWN card. Admin
 * Remote View still only ever shows the card on-screen, not this endpoint.
 *
 * Satori (what ImageResponse renders through) only understands inline
 * `style` objects and a constrained flexbox subset — no Tailwind classes, no
 * CSS files, no external icon components. That's why this is hand-built
 * plain JSX instead of reusing RewindPosterCard.tsx's markup.
 */

export const dynamic = "force-dynamic";

const ARCHETYPE_GLYPH: Record<string, string> = {
  flame: "\u{1F525}",
  clock: "⏰",
  sparkles: "✨",
  refresh: "\u{1F504}",
  book: "\u{1F4D6}",
  community: "\u{1F465}",
  shield: "\u{1F6E1}",
};

export async function GET(request: Request) {
  const session = await requireAuthSession();
  const userId = session?.user?.id;
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const role = session.user.role === "lecturer" ? "tutor" : "student";
  const data = await getRewindData(userId, role);
  if (!data) return new Response("No Wrap yet", { status: 404 });

  const accent = role === "tutor" ? "#7FD8DC" : "#D4AF37";
  const ring = data.avatarColor ?? accent;
  const glyph = ARCHETYPE_GLYPH[data.archetype.icon] ?? "✨";
  // Satori has no document to resolve a relative src against — every image
  // source here needs the real origin, taken from the request that's
  // actually hitting this route rather than an env var that might be stale.
  const origin = new URL(request.url).origin;
  const logoUrl = `${origin}/logo-mark.png`;
  const beccaUrl = `${origin}/mascot/becca-celebrating-bust.png`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "1080px",
          height: "1920px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px",
          color: "#ffffff",
          fontFamily: "sans-serif",
          background: "linear-gradient(185deg,#1a1410,#0a0809 70%)",
          position: "relative",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={mosaicDataUri(accent)}
          width={1080}
          height={1920}
          style={{ position: "absolute", top: 0, left: 0, width: "1080px", height: "1920px" }}
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={beccaUrl}
          width={260}
          height={260}
          style={{
            position: "absolute",
            bottom: -30,
            right: -40,
            width: 260,
            height: 260,
            objectFit: "contain",
            transform: "rotate(8deg)",
          }}
        />

        <div style={{ display: "flex", flexDirection: "row", justifyContent: "space-between", fontSize: 28 }}>
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              background: "rgba(0,0,0,0.4)",
              borderRadius: 999,
              padding: "10px 22px 10px 10px",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl} width={36} height={36} style={{ borderRadius: 18, marginRight: 16 }} />
            <span style={{ fontWeight: 700, letterSpacing: 4, textTransform: "uppercase" }}>EasyWay</span>
          </div>
          <span style={{ fontWeight: 700 }}>{data.year}</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", flexDirection: "row", alignItems: "center", marginBottom: 32 }}>
            {data.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={data.photoUrl}
                width={120}
                height={120}
                style={{ borderRadius: 60, objectFit: "cover", border: `6px solid ${ring}` }}
              />
            ) : (
              <div
                style={{
                  display: "flex",
                  width: 120,
                  height: 120,
                  borderRadius: 60,
                  background: "rgba(255,255,255,0.08)",
                  border: `6px solid ${ring}`,
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 48,
                  fontWeight: 700,
                }}
              >
                {data.initial}
              </div>
            )}
            <div
              style={{
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                marginLeft: 28,
                fontSize: 30,
                fontWeight: 700,
                color: accent,
                textTransform: "uppercase",
                letterSpacing: 2,
              }}
            >
              <span style={{ marginRight: 12 }}>{glyph}</span>
              <span>{data.archetype.label}</span>
            </div>
          </div>

          <div style={{ display: "flex", fontSize: 64, fontWeight: 800, lineHeight: 1.15 }}>{data.cardTagline}</div>
          <div style={{ display: "flex", fontSize: 30, opacity: 0.75, marginTop: 16 }}>
            {data.classesCount} {data.classesLabel} &middot; {data.streakDays}-day streak
          </div>

          <div style={{ display: "flex", flexDirection: "row", marginTop: 48 }}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                marginRight: 16,
                padding: 24,
                borderRadius: 20,
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)",
              }}
            >
              <span style={{ fontSize: 48, fontWeight: 800 }}>{data.hours}h</span>
              <span style={{ fontSize: 22, opacity: 0.7, textTransform: "uppercase", letterSpacing: 2 }}>studied</span>
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                padding: 24,
                borderRadius: 20,
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)",
              }}
            >
              <span style={{ fontSize: 48, fontWeight: 800 }}>{data.percentTop ? `Top ${data.percentTop}%` : "—"}</span>
              <span style={{ fontSize: 22, opacity: 0.7, textTransform: "uppercase", letterSpacing: 2 }}>
                {data.percentScope}
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "row", justifyContent: "space-between", fontSize: 24, opacity: 0.6 }}>
          <span>easywaylms.com</span>
          <span>world-class</span>
        </div>
      </div>
    ),
    { width: 1080, height: 1920 },
  );
}
