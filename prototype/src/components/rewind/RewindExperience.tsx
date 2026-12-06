"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import UnlockGame from "./UnlockGame";
import {
  BookOpenIcon,
  ClockIcon,
  CommunityIcon,
  FlameIcon,
  RefreshIcon,
  ShieldIcon,
  SparklesIcon,
} from "@/components/icons";
import type { RewindData } from "@/lib/rewind";

const ARCHETYPE_ICONS = {
  flame: FlameIcon,
  clock: ClockIcon,
  sparkles: SparklesIcon,
  refresh: RefreshIcon,
  book: BookOpenIcon,
  community: CommunityIcon,
  shield: ShieldIcon,
} as const;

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
          <Eyebrow>EasyWay Rewind</Eyebrow>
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

function ShareCard({ data }: { data: RewindData }) {
  const [shared, setShared] = useState(false);
  const Icon = ARCHETYPE_ICONS[data.archetype.icon];

  async function share() {
    const shareData = {
      title: "EasyWay Rewind",
      text: `${data.cardTagline} ${data.archetype.label} · ${data.hours}h this year · ${data.classesCount} ${data.classesLabel}. #EasyWayRewind`,
    };
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share(shareData);
        setShared(true);
        return;
      } catch {
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(shareData.text);
      setShared(true);
    } catch {
      setShared(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-5">
      <Eyebrow>Your card, ready to post</Eyebrow>
      <div
        className="relative mx-auto flex w-[220px] flex-col justify-between overflow-hidden rounded-[22px] border border-white/10 p-4 text-left text-white shadow-2xl"
        style={{
          aspectRatio: "9/16",
          background:
            "radial-gradient(120% 70% at 15% 0%, rgba(255,122,26,.35), transparent 55%), linear-gradient(185deg,#1a1410,#0a0809 70%)",
        }}
      >
        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.1em] opacity-85">
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" /> EasyWay
          </span>
          <span>{data.year}</span>
        </div>
        <div>
          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--accent)]">
            <Icon className="h-3.5 w-3.5" /> {data.archetype.label}
          </div>
          <h3 className="text-lg font-bold leading-tight">{data.cardTagline}</h3>
          <p className="mt-1 text-[11px] opacity-75">
            {data.classesCount} {data.classesLabel} · {data.streakDays}-day streak
          </p>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-white/10 bg-white/5 p-2">
              <b className="block text-base font-extrabold">{data.hours}h</b>
              <small className="text-[8px] uppercase tracking-wide opacity-70">studied</small>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/5 p-2">
              <b className="block text-base font-extrabold">{data.percentTop ? `Top ${data.percentTop}%` : "—"}</b>
              <small className="text-[8px] uppercase tracking-wide opacity-70">{data.percentScope}</small>
            </div>
          </div>
        </div>
        <div className="flex justify-between text-[9px] opacity-60">
          <span>easywaylms.com</span>
          <span>world-class</span>
        </div>
      </div>

      <div className="flex gap-2.5">
        <button
          type="button"
          onClick={share}
          className="rounded-xl px-4 py-2.5 text-sm font-bold text-black"
          style={{ background: "var(--accent)" }}
        >
          {shared ? "Shared!" : "Share to Status"}
        </button>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(
                `${data.cardTagline} ${data.archetype.label} · ${data.hours}h this year. #EasyWayRewind`,
              );
              setShared(true);
            } catch {
              /* clipboard unavailable — nothing to fall back to here */
            }
          }}
          className="rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-bold text-white"
        >
          Copy caption
        </button>
      </div>
    </div>
  );
}

export default function RewindExperience({ data }: { data: RewindData }) {
  const [phase, setPhase] = useState<"game" | "shuffle" | "deck">("game");
  const [index, setIndex] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  const slides = useMemo(buildSlides, []);
  const total = slides.length + 1; // + share card

  useEffect(() => {
    if (phase !== "shuffle") return;
    const t = window.setTimeout(() => setPhase("deck"), 900);
    return () => window.clearTimeout(t);
  }, [phase]);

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
      {phase === "game" && <UnlockGame onSolved={() => setPhase("shuffle")} />}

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
                {index < slides.length ? slides[index]!.render(data) : <ShareCard data={data} />}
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
