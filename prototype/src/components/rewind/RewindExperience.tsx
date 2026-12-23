"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ARCHETYPE_ICONS, RewindPosterCard } from "./RewindPosterCard";
import type { RewindData } from "@/lib/rewind";

const AUTOPLAY_MS = 4800;

type Slide = {
  id: string;
  render: (data: RewindData) => ReactNode;
};

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--accent)]">{children}</p>;
}

function FloatyBackdrop() {
  return (
    <>
      <motion.div
        aria-hidden
        className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-[var(--accent)]/20 blur-3xl"
        animate={{ y: [0, -16, 0], x: [0, 10, 0] }}
        transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        aria-hidden
        className="pointer-events-none absolute -bottom-20 -right-10 h-64 w-64 rounded-full bg-[var(--accent)]/10 blur-3xl"
        animate={{ y: [0, 18, 0], x: [0, -12, 0] }}
        transition={{ duration: 8, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
      />
    </>
  );
}

function buildSlides(): Slide[] {
  return [
    {
      id: "cover",
      render: (d) => (
        <>
          <Eyebrow>EasyWay Wrap</Eyebrow>
          <motion.div
            initial={{ opacity: 0, scale: 0.5, rotate: -30 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 160, damping: 14 }}
            className="mx-auto flex h-20 w-20 items-center justify-center rounded-full text-2xl font-bold text-black"
            style={{ background: "linear-gradient(145deg, var(--accent), #FFB273)" }}
          >
            {d.initial}
          </motion.div>
          <h2 className="mt-5 text-3xl font-bold text-white">{d.name.split(" ")[0]}'s {d.year}, unwrapped.</h2>
          <p className="mt-2 text-white/60">
            {d.classesCount} {d.classesLabel}. One long German sentence of a year. Let's go through it.
          </p>
        </>
      ),
    },
    {
      id: "level",
      render: (d) => (
        <>
          <Eyebrow>Where you are</Eyebrow>
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto inline-flex items-center gap-2 rounded-full border border-[var(--accent)]/50 bg-[var(--accent)]/10 px-4 py-2 text-sm font-bold text-[var(--accent)]"
          >
            {d.levelLabel}
          </motion.div>
          <h2 className="mt-5 text-2xl font-bold leading-tight text-white">{d.levelHeadline}</h2>
          <p className="mt-2 text-white/60">{d.levelSub}</p>
        </>
      ),
    },
    {
      id: "stat",
      render: (d) => (
        <>
          <Eyebrow>The numbers</Eyebrow>
          <motion.div
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 140, damping: 14 }}
            className="mt-2 font-black text-white"
            style={{ fontSize: "clamp(64px, 20vw, 92px)", lineHeight: 0.95 }}
          >
            {d.hours}
            <span className="text-2xl align-top">h</span>
          </motion.div>
          <p className="mt-1 text-white/60">{d.role === "tutor" ? "hours delivered this year" : "hours in class this year"}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <span className="rounded-full border border-[var(--accent)]/50 px-3 py-1.5 text-xs font-bold text-[var(--accent)]">
              {d.streakDays}-day streak
            </span>
            <span className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-bold text-white/70">
              {d.classesCount} {d.classesLabel}
            </span>
          </div>
        </>
      ),
    },
    {
      id: "archetype",
      render: (d) => {
        const Icon = ARCHETYPE_ICONS[d.archetype.icon];
        return (
          <>
            <Eyebrow>Your style</Eyebrow>
            <motion.div
              initial={{ opacity: 0, scale: 0.3, rotate: -60 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 150, damping: 12 }}
              className="mx-auto flex h-28 w-28 items-center justify-center rounded-3xl border border-white/15 bg-white/10"
            >
              <Icon className="h-12 w-12 text-[var(--accent)]" strokeWidth={1.6} />
            </motion.div>
            <h2 className="mt-5 text-2xl font-bold text-white">You're a {d.archetype.label}.</h2>
            <p className="mt-2 text-white/60">{d.archetype.line}</p>
          </>
        );
      },
    },
    {
      id: "community",
      render: (d) => (
        <>
          <Eyebrow>In the EasyWay community</Eyebrow>
          <motion.div
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 140, damping: 14 }}
            className="mt-2 font-black text-white"
            style={{ fontSize: "clamp(40px, 13vw, 56px)" }}
          >
            {d.communityHeadline}
          </motion.div>
          <p className="mt-3 text-white/60">{d.communitySub}</p>
        </>
      ),
    },
  ];
}

/**
 * Best-effort: the office finding out about a share a beat late is fine; a
 * failed track() must never block the share itself.
 *
 * `/api/rewind/track` records against the CALLER's own session — there is no
 * "on behalf of" parameter, by design (see that route's own comment). Admin
 * Remote View renders someone else's real data under the admin's session, so
 * the one guard that matters is right here: a no-op skips the call rather
 * than quietly writing a "generated"/"shared" row credited to the admin.
 */
function trackRewind(
  kind: "generated" | "shared",
  method?: "native" | "copy" | "image" | "download",
  readOnly?: boolean,
) {
  if (readOnly) return;
  void fetch("/api/rewind/track", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, method }),
    keepalive: true,
  }).catch(() => {});
}

const CONFETTI_COLORS = ["#D4AF37", "#7FD8DC", "#FF7A1A", "#7C5CFF", "#E8556D", "#ffffff"];

/**
 * A one-shot burst, not a loop — this is the "you made it" beat, not
 * wallpaper. framer-motion is already a dependency everywhere else in this
 * deck, so this is a handful of motion.div pieces, not a new package.
 */
function ConfettiBurst() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => ({
        id: i,
        x: Math.random() * 100,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        delay: Math.random() * 0.3,
        duration: 1.6 + Math.random() * 0.9,
        rotate: Math.random() * 360,
        size: 6 + Math.random() * 6,
      })),
    [],
  );

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {pieces.map((p) => (
        <motion.div
          key={p.id}
          className="absolute top-0 rounded-sm"
          style={{ left: `${p.x}%`, width: p.size, height: p.size * 0.4, background: p.color }}
          initial={{ y: -20, opacity: 1, rotate: 0 }}
          animate={{ y: "110vh", opacity: [1, 1, 0], rotate: p.rotate }}
          transition={{ duration: p.duration, delay: p.delay, ease: "easeIn" }}
        />
      ))}
    </div>
  );
}

function ShareCard({ data, readOnly }: { data: RewindData; readOnly?: boolean }) {
  const [shared, setShared] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [showConfetti, setShowConfetti] = useState(true);

  useEffect(() => {
    trackRewind("generated", undefined, readOnly);
    const timer = setTimeout(() => setShowConfetti(false), 2600);
    return () => clearTimeout(timer);
  }, [readOnly]);

  const caption = `${data.cardTagline} ${data.archetype.label} · ${data.hours}h this year · ${data.classesCount} ${data.classesLabel}. #EasyWayWrap`;

  /**
   * The actual shareable file — fetched from /api/rewind/card-image (a real
   * PNG, rendered server-side via next/og, same data as the card on screen).
   * Text-only sharing was the whole reach problem before: nothing to attach.
   */
  async function fetchCardImage(): Promise<File | null> {
    try {
      const res = await fetch("/api/rewind/card-image");
      if (!res.ok) return null;
      const blob = await res.blob();
      return new File([blob], "easyway-wrap.png", { type: "image/png" });
    } catch {
      return null;
    }
  }

  async function shareImage() {
    setImageBusy(true);
    try {
      const file = await fetchCardImage();
      if (file && typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "EasyWay Wrap", text: caption });
          setShared(true);
          trackRewind("shared", "image");
          return;
        } catch {
          return;
        }
      }
      // No file-sharing support here (most desktop browsers) — fall back to
      // a plain text share, same as before this existed.
      if (typeof navigator !== "undefined" && navigator.share) {
        try {
          await navigator.share({ title: "EasyWay Wrap", text: caption });
          setShared(true);
          trackRewind("shared", "native");
          return;
        } catch {
          return;
        }
      }
      await navigator.clipboard.writeText(caption);
      setShared(true);
      trackRewind("shared", "copy");
    } finally {
      setImageBusy(false);
    }
  }

  async function downloadImage() {
    setImageBusy(true);
    try {
      const file = await fetchCardImage();
      if (!file) return;
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = "easyway-wrap.png";
      a.click();
      URL.revokeObjectURL(url);
      setShared(true);
      trackRewind("shared", "download");
    } finally {
      setImageBusy(false);
    }
  }

  return (
    <div className="relative flex flex-col items-center gap-5">
      {showConfetti ? <ConfettiBurst /> : null}
      <Eyebrow>Your card, ready to post</Eyebrow>
      <RewindPosterCard data={data} />

      {readOnly ? (
        // Share/Download hit /api/rewind/card-image, which is self-service
        // only — it renders the CALLER's own card, so an admin clicking
        // these in someone else's preview would get their own card, not the
        // one on screen. Remote View shows, it never acts.
        <p className="max-w-[26ch] text-center text-[11px] font-semibold uppercase tracking-[0.1em] text-white/35">
          Remote view — read only, no share or download here
        </p>
      ) : (
      <div className="flex flex-wrap justify-center gap-2.5">
        <button
          type="button"
          disabled={imageBusy}
          onClick={shareImage}
          className="rounded-xl px-4 py-2.5 text-sm font-bold text-black disabled:opacity-60"
          style={{ background: "var(--accent)" }}
        >
          {shared ? "Shared!" : imageBusy ? "Preparing…" : "Share image"}
        </button>
        <button
          type="button"
          disabled={imageBusy}
          onClick={downloadImage}
          className="rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
        >
          Download image
        </button>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(caption);
              setShared(true);
              trackRewind("shared", "copy");
            } catch {
              /* clipboard unavailable — nothing to fall back to here */
            }
          }}
          className="rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-bold text-white"
        >
          Copy caption
        </button>
      </div>
      )}
    </div>
  );
}

export default function RewindExperience({ data, readOnly }: { data: RewindData; readOnly?: boolean }) {
  /**
   * No "spell the word" gate anymore — the only thing it was ever doing was
   * sitting between a student and the one thing they came for. Two weeks
   * live and not one person had made it to the card. The shuffle is purely
   * decorative beat before the deck opens, not an obstacle.
   */
  const [phase, setPhase] = useState<"shuffle" | "deck">("shuffle");
  const [index, setIndex] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  const slides = useMemo(buildSlides, []);
  const total = slides.length + 1; // + share card

  useEffect(() => {
    if (phase !== "shuffle") return;
    const t = window.setTimeout(() => setPhase("deck"), 900);
    return () => window.clearTimeout(t);
  }, [phase]);

  // A nudge email linking straight back here is only worth sending if it
  // skips the replay a returning visitor has already seen — ?share=1 drops
  // them straight on the card they came back to post, not slide one again.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("share") !== "1") return;
    setPhase("deck");
    setAutoplay(false);
    setIndex(total - 1);
  }, [total]);

  useEffect(() => {
    if (phase !== "deck" || !autoplay || index >= total - 1) return;
    const t = window.setTimeout(() => setIndex((i) => Math.min(total - 1, i + 1)), AUTOPLAY_MS);
    return () => window.clearTimeout(t);
  }, [phase, autoplay, index, total]);

  function manualGo(delta: number) {
    setAutoplay(false);
    setIndex((i) => Math.max(0, Math.min(total - 1, i + delta)));
  }

  return (
    <div className="relative mx-auto flex h-full max-w-[480px] flex-col overflow-hidden bg-[#0b0b0c]">
      {phase === "shuffle" && (
        <div className="flex h-full items-center justify-center">
          {[0, 1, 2].map((i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, rotate: (i - 1) * 30, x: (i - 1) * 60, scale: 0.6 }}
              animate={{ opacity: 1, rotate: (i - 1) * 10, x: (i - 1) * 14, scale: 1 }}
              transition={{ type: "spring", stiffness: 200, damping: 16, delay: i * 0.08 }}
              className="absolute h-44 w-28 rounded-2xl border border-white/15"
              style={{ background: "linear-gradient(160deg,#1a1410,#0a0809)" }}
            />
          ))}
        </div>
      )}

      {phase === "deck" && (
        <div className="relative flex h-full flex-col">
          <FloatyBackdrop />

          <div className="relative z-10 flex gap-1.5 px-3 pt-3">
            {Array.from({ length: total }).map((_, i) => (
              <div key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/15">
                <motion.div
                  className="h-full bg-[var(--accent)]"
                  initial={false}
                  animate={{ width: i < index ? "100%" : i === index ? "100%" : "0%" }}
                  transition={{ duration: i === index && autoplay ? AUTOPLAY_MS / 1000 : 0, ease: "linear" }}
                />
              </div>
            ))}
          </div>

          <div className="relative z-10 flex flex-1 items-center justify-center px-7 py-10">
            <AnimatePresence mode="wait">
              <motion.div
                key={index}
                drag="x"
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={0.6}
                onDragEnd={(_, info) => {
                  if (info.offset.x < -70) manualGo(1);
                  else if (info.offset.x > 70) manualGo(-1);
                }}
                initial={{ opacity: 0, scale: 0.85, rotate: 6, y: 20 }}
                animate={{ opacity: 1, scale: 1, rotate: 0, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, rotate: -6, y: -30 }}
                transition={{ type: "spring", stiffness: 220, damping: 22 }}
                className="w-full text-center"
              >
                {index < slides.length ? slides[index]!.render(data) : <ShareCard data={data} readOnly={readOnly} />}
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="relative z-10 flex items-center justify-between px-6 pb-8">
            <button
              type="button"
              onClick={() => manualGo(-1)}
              disabled={index === 0}
              className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/70 disabled:opacity-30"
            >
              Back
            </button>
            {index < total - 1 && (
              <button
                type="button"
                onClick={() => manualGo(1)}
                className="rounded-full px-5 py-2 text-xs font-bold text-black"
                style={{ background: "var(--accent)" }}
              >
                Next
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
