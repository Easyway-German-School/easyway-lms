"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { SpeakerIcon } from "@/components/icons";
import ChristmasCard, { sayInGerman } from "@/components/christmas/ChristmasCard";
import { SnowBank, SnowScene } from "@/components/christmas/ChristmasDecor";
import ChristmasDialog from "@/components/christmas/ChristmasDialog";
import Mascot from "@/components/Mascot";
import { christmasPopupKey, isChristmasPopupTime } from "@/lib/christmas";
import { useMoment } from "@/lib/moment-queue";

/**
 * BECCA SAYS MERRY CHRISTMAS, with a present to open.
 *
 * Once per person, in every portal. In the student portal it waits its turn in
 * the moment queue; the other shells have no queue, so there it opens on its
 * own a beat after the page settles. Inside the present is a Christmas card with
 * their name on it. Never in a live class.
 */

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
  }, [open, who]);

  if (typeof document === "undefined" || !who) return null;

  const first = user?.name?.trim().split(/\s+/)[0];
  const line = ROLE_LINES[(user?.role ?? "").toLowerCase()] ?? "Thank you for being part of the school this year. Today is for rest and joy.";

  return (
    <ChristmasDialog open={open} onClose={dismiss} labelledBy="christmas-title">
      {opened ? (
        <>
          <ChristmasCard who={who} name={user?.name} titleId="christmas-title" />
                {!reduceMotion && (
                  <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/3 z-20">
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
        </>
      ) : (
        <>
            <div className="relative h-60">
              <span className="absolute left-1/2 top-8 h-48 w-48 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(246,213,139,0.42),transparent_68%)]" />
              <SnowScene className="absolute inset-x-0 bottom-0 h-32 w-full" />
              <Mascot mood="celebrating" className="!absolute bottom-3 left-1/2 h-52 w-64 -translate-x-1/2" />
              <SnowBank className="absolute inset-x-0 -bottom-px h-9 w-full" />
            </div>

            <div className="relative bg-white px-6 pb-6 pt-1 text-[#14231E]">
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
              </div>
            </div>
        </>
      )}
    </ChristmasDialog>
  );
}
