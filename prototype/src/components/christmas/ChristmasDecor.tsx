"use client";

import { usePathname } from "next/navigation";
import { isChristmasSeason } from "@/lib/christmas";

/**
 * Falling snow, over every page.
 *
 * Plain CSS on transform and opacity only, so the compositor does the work and
 * no JavaScript runs per frame. Weak phones (`.reduce-fx`) get a third of the
 * flakes, reduced motion gets none, and a live class never has any: that screen
 * already asks everything a phone has. See "Christmas" in globals.css.
 */
const FLAKES = Array.from({ length: 24 }, (_, i) => ({
  left: (i * 41.7 + 3) % 100,
  size: 4 + ((i * 7) % 5),
  duration: 13 + ((i * 5) % 11),
  delay: -((i * 3.7) % 20),
  drift: ((i % 5) - 2) * 22,
}));

export function ChristmasSnow() {
  const pathname = usePathname() ?? "";
  if (!isChristmasSeason() || pathname.startsWith("/live")) return null;
  return (
    <div aria-hidden className="xmas-snow">
      {FLAKES.map((flake, i) => (
        <i
          key={i}
          style={{
            left: `${flake.left}%`,
            width: flake.size,
            height: flake.size,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
            ["--drift" as string]: `${flake.drift}px`,
          }}
        />
      ))}
    </div>
  );
}

/** Fairy lights strung under a header. The parent must be positioned. */
export function ChristmasLights({ className = "top-full" }: { className?: string }) {
  if (!isChristmasSeason()) return null;
  return (
    <span aria-hidden className={`xmas-lights ${className}`}>
      <span className="xmas-lights-a" />
      <span className="xmas-lights-b" />
    </span>
  );
}

/** A Santa hat for the corner of a logo. */
export function SantaHat({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 32" aria-hidden className={`pointer-events-none print:hidden ${className}`}>
      <path d="M6 23C7 11 14 3 23 3c8 0 12 6 12 15l-4 1c0-4-2-6-4-7 1 4 2 7 2 11Z" fill="#D21F33" />
      <path d="M23 3c8 0 12 6 12 15l-4 1c0-6-4-12-8-16Z" fill="#A81225" />
      <rect x="3" y="21" width="29" height="8" rx="4" fill="#fff" stroke="#E3DADA" strokeWidth=".8" />
      <circle cx="33.5" cy="20" r="4" fill="#fff" stroke="#E3DADA" strokeWidth=".8" />
    </svg>
  );
}

/** Snowy hills and firs, along the bottom of a night scene. */
export function SnowScene({ className = "" }: { className?: string }) {
  const firs = [[36, 104, 1], [78, 112, 0.7], [330, 100, 0.85], [372, 108, 1.15], [420, 116, 0.7]];
  return (
    <svg viewBox="0 0 480 160" preserveAspectRatio="xMidYMax slice" aria-hidden className={className}>
      <path d="M0 104C90 66 170 92 250 84S410 58 480 88V160H0Z" fill="#1C5B49" />
      {firs.map(([x, y, s]) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
          <path d="M0-54 14-30H7L20-10H10L25 12H-25L-10-10H-20L-7-30H-14Z" fill="#0B3A2C" />
          <path d="M0-54 14-30Q5-36 0-31-5-36-14-30Z" fill="#EAF4F4" opacity=".85" />
        </g>
      ))}
      <path d="M0 124C80 96 170 126 260 112S420 104 480 118V160H0Z" fill="#DCEBEE" />
      <path d="M0 142C110 122 220 146 320 134S440 132 480 138V160H0Z" fill="#fff" />
    </svg>
  );
}

/** The nearest drift. Goes in FRONT of Becca, so she stands in the snow and not on it. */
export function SnowBank({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 480 40" preserveAspectRatio="none" aria-hidden className={`pointer-events-none ${className}`}>
      <path d="M0 18C90 2 190 24 290 12S420 6 480 16V40H0Z" fill="#fff" />
    </svg>
  );
}
