"use client";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";

/**
 * The gate in front of a Rewind: spell a four-letter German word to get in.
 * Deliberately has no skip — see rewind.ts's header for why this exists at
 * all (it's the "ceremony" before the reveal, not a real obstacle) — and
 * deliberately keeps no record of having been solved, so reopening the page
 * always starts here again rather than unlocking it once and for all.
 */

const WORD = "FREI"; // "free" — four taps, done in a few seconds

type Letter = { ch: string; id: number };

function shuffledLetters(): Letter[] {
  const letters = WORD.split("").map((ch, id) => ({ ch, id }));
  for (let i = letters.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [letters[i], letters[j]] = [letters[j]!, letters[i]!];
  }
  return letters;
}

export default function UnlockGame({ onSolved }: { onSolved: () => void }) {
  const [round, setRound] = useState(0);
  const letters = useMemo(() => shuffledLetters(), [round]);
  const [filled, setFilled] = useState<Array<string | null>>(() => new Array(WORD.length).fill(null));
  const [usedIds, setUsedIds] = useState<Set<number>>(new Set());
  const [shake, setShake] = useState(false);

  function place(letter: Letter) {
    if (usedIds.has(letter.id)) return;
    const nextIndex = filled.indexOf(null);
    if (nextIndex === -1) return;

    const nextFilled = [...filled];
    nextFilled[nextIndex] = letter.ch;
    const nextUsed = new Set(usedIds);
    nextUsed.add(letter.id);
    setFilled(nextFilled);
    setUsedIds(nextUsed);

    if (nextFilled.every((c) => c !== null)) {
      const word = nextFilled.join("");
      if (word === WORD) {
        window.setTimeout(onSolved, 380);
      } else {
        setShake(true);
        window.setTimeout(() => {
          setShake(false);
          setFilled(new Array(WORD.length).fill(null));
          setUsedIds(new Set());
          setRound((r) => r + 1);
        }, 500);
      }
    }
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--accent)]"
      >
        Unlock your Rewind
      </motion.div>
      <motion.h1
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.05 }}
        className="text-3xl font-bold text-white"
      >
        Spell it to begin
      </motion.h1>
      <p className="max-w-[26ch] text-sm text-white/60">Four taps, in order, and you're in.</p>

      <motion.div
        animate={shake ? { x: [0, -8, 8, -6, 6, 0] } : { x: 0 }}
        transition={{ duration: 0.4 }}
        className="flex gap-2"
      >
        {filled.map((ch, i) => (
          <div
            key={i}
            className={`flex h-13 w-11 items-center justify-center rounded-xl border text-xl font-bold text-white transition-colors ${
              ch ? "border-[var(--accent)] bg-[var(--accent)]/15" : "border-dashed border-white/25"
            }`}
            style={{ height: "52px" }}
          >
            {ch ?? ""}
          </div>
        ))}
      </motion.div>

      <div className="flex flex-wrap justify-center gap-2">
        {letters.map((letter, i) => {
          const used = usedIds.has(letter.id);
          return (
            <motion.button
              key={`${round}-${letter.id}`}
              type="button"
              disabled={used}
              onClick={() => place(letter)}
              initial={{ opacity: 0, y: 18, rotate: i % 2 === 0 ? -10 : 10 }}
              animate={{ opacity: used ? 0.25 : 1, y: 0, rotate: 0 }}
              transition={{ type: "spring", stiffness: 260, damping: 18, delay: i * 0.05 }}
              whileTap={{ scale: 0.88 }}
              className="flex h-13 w-11 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-xl font-bold text-white"
              style={{ height: "52px" }}
            >
              {letter.ch}
            </motion.button>
          );
        })}
      </div>

      <p className="text-[13px] text-white/50">
        Hint: <b className="text-white/80">what you are the second this unlocks.</b>
      </p>
    </div>
  );
}
