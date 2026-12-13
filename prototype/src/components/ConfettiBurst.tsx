"use client";

import { useMemo } from "react";

/**
 * A burst of falling confetti, pure CSS — no canvas, no dependency.
 *
 * Each piece is a positioned <span> with a randomised fall/spin animation
 * generated once per mount via `useMemo`, so re-renders (the parent's own
 * state changes) do not restart or jitter the animation. Fixed-position and
 * `pointer-events: none` so it never blocks the "Download" button it is
 * celebrating.
 */

const COLORS = ["#D81E22", "#FFCE00", "#0B0B0B", "#16A34A", "#2563EB", "#F59E0B"];

type Piece = {
  left: number;
  delay: number;
  duration: number;
  drift: number;
  size: number;
  color: string;
  rotation: number;
};

export default function ConfettiBurst({ count = 70 }: { count?: number }) {
  const pieces = useMemo<Piece[]>(
    () =>
      Array.from({ length: count }, () => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.6,
        duration: 2.6 + Math.random() * 1.8,
        drift: (Math.random() - 0.5) * 140,
        size: 6 + Math.random() * 7,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        rotation: Math.random() * 360,
      })),
    [count],
  );

  return (
    <div className="confetti-burst" aria-hidden="true">
      <style>{`
        .confetti-burst { position: fixed; inset: 0; overflow: hidden; pointer-events: none; z-index: 60; }
        .confetti-piece {
          position: absolute; top: -5vh;
          animation-name: confetti-fall; animation-timing-function: cubic-bezier(0.22, 0.61, 0.36, 1);
          animation-fill-mode: forwards;
        }
        @keyframes confetti-fall {
          0% { transform: translate(0, 0) rotate(0deg); opacity: 1; }
          100% { transform: translate(var(--drift), 110vh) rotate(720deg); opacity: 0.9; }
        }
      `}</style>
      {pieces.map((piece, index) => (
        <span
          key={index}
          className="confetti-piece"
          style={
            {
              left: `${piece.left}%`,
              width: piece.size,
              height: piece.size * 0.4,
              background: piece.color,
              borderRadius: 1,
              animationDelay: `${piece.delay}s`,
              animationDuration: `${piece.duration}s`,
              transform: `rotate(${piece.rotation}deg)`,
              "--drift": `${piece.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
