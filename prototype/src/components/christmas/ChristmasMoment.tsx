"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CrossIcon, SpeakerIcon } from "@/components/icons";
import { ChristmasLights, SnowBank, SnowScene } from "@/components/christmas/ChristmasDecor";
import Mascot from "@/components/Mascot";
import { christmasPopupKey, christmasWordFor, isChristmasPopupTime } from "@/lib/christmas";
import { useMoment } from "@/lib/moment-queue";

/**
 * BECCA SAYS MERRY CHRISTMAS, with a present to open.
 *
 * Once per person, in every portal. In the student portal it waits its turn in
 * the moment queue; the other shells have no queue, so there it opens on its
 * own a beat after the page settles. Inside the present is one German word.
 * Never in a live class.
 */

function sayInGerman(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const line = new SpeechSynthesisUtterance(text);
  line.lang = "de-DE";
  line.rate = 0.88;
  window.speechSynthesis.speak(line);
}

const BURST = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2;
  const reach = 70 + (i % 3) * 34;
  return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach * 0.75 - 24, colour: ["#F6D58B", "#E5384C", "#ffffff"][i % 3] };
});

function Present() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className="h-9 w-9">
      <rect x="7" y="21" width="34" height="22" rx="4" fill="#fff" />
      <rect x="4" y="13" width="40" height="11" rx="3.5" fill="#FBEFD3" />
      <path d="M20.5 13h7v30h-7Z" fill="#E0A83A" />
      <path d="M24 13C18 13 12 11 13 6.500S22 5 24 13ZM24 13C30 13 36 11 35 6.500S26 5 24 13Z" fill="none" stroke="#E0A83A" strokeWidth="3" />
    </svg>
  );
}

const ROLE_LINES: Record<string, string> = {
  student: "You showed up for your German this year, and I noticed. Today, no homework. Just joy.",
  lecturer: "Your students are better because of you. Today, no marking. Just joy.",
  tutor: "Your students are better because of you. Today, no marking. Just joy.",
};

export default function ChristmasMoment() {
  const pathname = usePathname() ?? "";
  const reduceMotion = useReducedMotion();
  const { data: session } = useSession();
  const user = session?.user as { id?: string; email?: string | null; name?: string | null; role?: string } | undefined;
  const who = user?.id ?? user?.email ?? null;

  const [due, setDue] = useState(false);
  const [opened, setOpened] = useState(false);
  const { open, close: release } = useMoment("christmas", due && !pathname.startsWith("/live"));
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!who || !isChristmasPopupTime()) return;
    let seen = false;
    try {
      seen = Boolean(localStorage.getItem(christmasPopupKey(who)));
    } catch {
      seen = true; // No storage means no way to remember, and a popup on every page is worse than none.
    }
    if (seen) return;
    const timer = window.setTimeout(() => setDue(true), 900);
    return () => window.clearTimeout(timer);
  }, [who]);

  const dismiss = () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setDue(false);
    release();
  };

  // Seen once it is really on screen, not when it is only waiting its turn.
  useEffect(() => {
    if (!open || !who) return;
    try {
      localStorage.setItem(christmasPopupKey(who), "1");
    } catch {
      /* Handled above: without storage it never opens. */
    }
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dismiss only calls stable setters and `release`
  }, [open, who]);

  if (typeof document === "undefined" || !who) return null;

  const first = user?.name?.trim().split(/\s+/)[0];
  const gift = christmasWordFor(who);
  const line = ROLE_LINES[(user?.role ?? "").toLowerCase()] ?? "Thank you for being part of the school this year. Today is for rest and joy.";

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="christmas"
          className="fixed inset-0 z-[90] grid place-items-center overflow-y-auto bg-[#03110d]/75 p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={dismiss}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="christmas-title"
            onClick={(event) => event.stopPropagation()}
            className="xmas-night relative w-full max-w-[25rem] overflow-hidden rounded-[32px] text-center text-white shadow-[0_40px_120px_-20px_rgba(0,0,0,0.8)]"
            initial={reduceMotion ? { opacity: 0 } : { y: 40, scale: 0.94, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 20, scale: 0.97, opacity: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 26 }}
          >
            <ChristmasLights className="top-0 z-10" />
            <button
              ref={closeRef}
              type="button"
              onClick={dismiss}
              aria-label="Close"
              className="absolute right-3 top-6 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/25 text-white/90 outline-none transition hover:bg-black/40 focus-visible:ring-2 focus-visible:ring-white"
            >
              <CrossIcon className="h-4 w-4" />
            </button>

            <div className="relative h-60">
              <span className="absolute left-1/2 top-8 h-48 w-48 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(246,213,139,0.42),transparent_68%)]" />
              <SnowScene className="absolute inset-x-0 bottom-0 h-32 w-full" />
              <Mascot mood="celebrating" className="!absolute bottom-3 left-1/2 h-52 w-64 -translate-x-1/2" />
              <SnowBank className="absolute inset-x-0 -bottom-px h-9 w-full" />
            </div>

            <div className="bg-white px-6 pb-6 pt-1 text-[#14231E]">
              <p className="text-sm font-semibold text-[#0F6B4A]">Merry Christmas{first ? `, ${first}` : ""}</p>
              <h2 id="christmas-title" className="mt-0.5 flex items-center justify-center gap-2 text-[1.75rem] font-extrabold leading-tight tracking-tight">
                Frohe Weihnachten!
                <button
                  type="button"
                  onClick={() => sayInGerman(`Frohe Weihnachten${first ? `, ${first}` : ""}!`)}
                  aria-label="Hear it in German"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#E8F3EE] text-[#0F6B4A] transition active:scale-90"
                >
                  <SpeakerIcon className="h-4 w-4" />
                </button>
              </h2>
              <p className="mx-auto mt-2 max-w-[19rem] text-[15px] leading-relaxed text-[#42534D]">{line}</p>

              <div className="relative mt-5">
                {opened && !reduceMotion && (
                  <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2">
                    {BURST.map((bit, i) => (
                      <motion.i
                        key={i}
                        className="absolute h-2 w-2 rounded-full"
                        style={{ background: bit.colour, boxShadow: "0 0 0 1px rgba(224,168,58,.35)" }}
                        initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                        animate={{ x: bit.x, y: bit.y, opacity: 0, scale: 0.4 }}
                        transition={{ duration: 0.9, ease: "easeOut" }}
                      />
                    ))}
                  </span>
                )}
                {opened ? (
                  <motion.div initial={reduceMotion ? false : { scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 300, damping: 20 }}>
                    <div className="rounded-3xl bg-[#FDF6E6] px-5 py-4">
                      <p className="text-[13px] font-medium text-[#7A5A14]">Your word from Becca</p>
                      <p className="mt-1 text-2xl font-extrabold tracking-tight text-[#B3172B]">{gift.word}</p>
                      <button type="button" onClick={() => sayInGerman(gift.word)} className="mt-1 inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[13px] text-[#42534D]">
                        <SpeakerIcon className="h-3.5 w-3.5" />
                        {gift.say}
                      </button>
                      <p className="mt-1 text-[15px] leading-snug text-[#14231E]">{gift.meaning}</p>
                    </div>
                    <button type="button" onClick={dismiss} className="mt-4 h-13 w-full rounded-full bg-[#0F6B4A] py-3.5 text-[15px] font-bold text-white transition hover:brightness-110 active:scale-[0.98]">
                      Danke, Becca!
                    </button>
                  </motion.div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setOpened(true)}
                    className="flex w-full items-center justify-center gap-3 rounded-full bg-[#C8192E] py-3 text-[16px] font-bold text-white shadow-[0_14px_30px_-12px_rgba(200,25,46,0.8)] transition hover:brightness-110 active:scale-[0.98]"
                  >
                    <motion.span animate={reduceMotion ? {} : { rotate: [0, -9, 8, -6, 0, 0] }} transition={{ duration: 1.8, repeat: Infinity, times: [0, 0.1, 0.2, 0.3, 0.4, 1] }}>
                      <Present />
                    </motion.span>
                    Open your present
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
