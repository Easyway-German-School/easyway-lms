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
import { mosaicDataUri } from "@/lib/rewind-mosaic";

export const ARCHETYPE_ICONS = {
  flame: FlameIcon,
  clock: ClockIcon,
  sparkles: SparklesIcon,
  refresh: RefreshIcon,
  book: BookOpenIcon,
  community: CommunityIcon,
  shield: ShieldIcon,
} as const;

/**
 * The card itself — pulled out of RewindExperience so the admin campaign
 * monitor can render the EXACT same poster from a frozen RewindEvent
 * snapshot, without pulling the whole interactive deck (framer-motion, the
 * unlock game, autoplay) into the admin bundle.
 */
export function RewindPosterCard({ data }: { data: RewindData }) {
  const Icon = ARCHETYPE_ICONS[data.archetype.icon];
  const ring = data.avatarColor ?? "var(--accent)";
  const accent = data.role === "tutor" ? "#7FD8DC" : "#D4AF37";
  return (
    <div
      className="relative mx-auto flex w-[220px] flex-col justify-between overflow-hidden rounded-[22px] border border-white/10 p-4 text-left text-white shadow-2xl"
      style={{
        aspectRatio: "9/16",
        background:
          "radial-gradient(120% 70% at 15% 0%, rgba(255,122,26,.35), transparent 55%), linear-gradient(185deg,#1a1410,#0a0809 70%)",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a data-URI pattern tile, not an optimisable asset. */}
      <img src={mosaicDataUri(accent)} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-cover" />
      {/* eslint-disable-next-line @next/next/no-img-element -- a small sticker, not worth next/image's overhead here. */}
      <img
        src="/mascot/becca-celebrating-bust.png"
        alt=""
        className="pointer-events-none absolute -bottom-3 -right-4 h-20 w-20 rotate-[8deg] object-contain drop-shadow-[0_8px_16px_rgba(0,0,0,0.5)]"
      />

      <div className="relative z-10 flex items-center justify-between">
        <span className="flex items-center gap-1.5 rounded-full bg-black/40 py-1 pl-1 pr-2.5 backdrop-blur-sm">
          {/* eslint-disable-next-line @next/next/no-img-element -- the real wordmark, not a decoded next/image asset. */}
          <img src="/logo-mark.png" alt="EasyWay" className="h-4 w-4 rounded-full object-contain" />
          <span className="text-[10px] font-bold uppercase tracking-[0.1em]">EasyWay</span>
        </span>
        <span className="relative z-10 text-[10px] font-bold uppercase tracking-[0.1em] opacity-85">{data.year}</span>
      </div>
      <div className="relative z-10">
        <div className="mb-2 flex items-center gap-2.5">
          {data.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- a share card rendered off-domain photos; next/image's loader would reject them.
            <img
              src={data.photoUrl}
              alt=""
              className="h-10 w-10 rounded-full object-cover"
              style={{ border: `2px solid ${ring}` }}
            />
          ) : (
            <div
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-sm font-bold"
              style={{ border: `2px solid ${ring}` }}
            >
              {data.initial}
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--accent)]">
            <Icon className="h-3.5 w-3.5" /> {data.archetype.label}
          </div>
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
      <div className="relative z-10 flex justify-between text-[9px] opacity-60">
        <span>easywaylms.com</span>
        <span>world-class</span>
      </div>
    </div>
  );
}
