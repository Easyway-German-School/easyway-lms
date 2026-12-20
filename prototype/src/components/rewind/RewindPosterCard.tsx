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
  return (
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
      <div className="flex justify-between text-[9px] opacity-60">
        <span>easywaylms.com</span>
        <span>world-class</span>
      </div>
    </div>
  );
}
