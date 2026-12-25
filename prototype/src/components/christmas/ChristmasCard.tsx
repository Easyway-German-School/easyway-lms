"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { DownloadIcon, ShareSquareIcon, SpeakerIcon } from "@/components/icons";
import { christmasWordFor } from "@/lib/christmas";
import { drawChristmasCard } from "@/lib/christmas-card";

export function sayInGerman(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const line = new SpeechSynthesisUtterance(text);
  line.lang = "de-DE";
  line.rate = 0.88;
  window.speechSynthesis.speak(line);
}

type Card = { file: File; url: string; canShare: boolean };

/** What is inside the present: their own card, to post or keep. Lives in a ChristmasDialog. */
export default function ChristmasCard({ who, name, titleId }: { who: string; name?: string | null; titleId: string }) {
  const reduceMotion = useReducedMotion();
  const [card, setCard] = useState<Card | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState(false);
  const gift = christmasWordFor(who);

  // Drawn before anyone taps: phones refuse to open the share sheet if the
  // file is still being made when the tap has gone cold.
  useEffect(() => {
    let stale = false;
    let url = "";
    drawChristmasCard(who, name)
      .then((file) => {
        if (stale) return;
        url = URL.createObjectURL(file);
        setCard({ file, url, canShare: Boolean(navigator.canShare?.({ files: [file] })) });
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [who, name, attempt]);

  const save = useCallback(() => {
    if (!card) return;
    const link = document.createElement("a");
    link.href = card.url;
    link.download = card.file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setSaved(true);
  }, [card]);

  const share = useCallback(async () => {
    if (!card) return;
    try {
      await navigator.share({ files: [card.file] });
    } catch (error) {
      // Closing the share sheet is a choice. Anything else still leaves them with the picture.
      if ((error as Error)?.name !== "AbortError") save();
    }
  }, [card, save]);

  const primary = "flex w-full items-center justify-center gap-2 rounded-full bg-[#C8192E] py-3.5 text-[16px] font-bold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60";

  return (
    <div className="px-6 pb-6 pt-8">
      <h2 id={titleId} className="px-10 text-xl font-extrabold tracking-tight">Your Christmas card</h2>

      <div className="mx-auto mt-4 aspect-[9/16] h-[min(54dvh,30rem)] overflow-hidden rounded-[20px] bg-white/10 shadow-[0_24px_50px_-18px_rgba(0,0,0,0.7)]">
        {card ? (
          <motion.img
            src={card.url}
            alt={`Christmas card with Becca and the German word ${gift.word}: ${gift.meaning}`}
            className="h-full w-full object-cover"
            initial={reduceMotion ? false : { scale: 1.06, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
          />
        ) : (
          <div className="grid h-full place-items-center px-6 text-sm text-white/80" role="status">
            {failed ? "Your card didn't load. Check your internet and try again." : "Wrapping your card…"}
          </div>
        )}
      </div>

      <button type="button" onClick={() => sayInGerman(gift.word)} className="mt-3 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm text-white/90 transition hover:bg-white/10">
        <SpeakerIcon className="h-4 w-4" />
        Hear “{gift.word}”
      </button>

      <div className="mt-3 grid gap-2">
        {failed ? (
          <button type="button" className={primary} onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>
            Try again
          </button>
        ) : card && !card.canShare ? (
          <button type="button" className={primary} onClick={save}>
            <DownloadIcon className="h-5 w-5" />
            {saved ? "Saved" : "Save card"}
          </button>
        ) : (
          <>
            <button type="button" className={primary} onClick={share} disabled={!card}>
              <ShareSquareIcon className="h-5 w-5" />
              Share card
            </button>
            <button type="button" onClick={save} disabled={!card} className="flex w-full items-center justify-center gap-2 rounded-full bg-white/10 py-3 text-[15px] font-semibold text-white transition hover:bg-white/20 active:scale-[0.98] disabled:opacity-60">
              <DownloadIcon className="h-4.5 w-4.5" />
              {saved ? "Saved" : "Save to phone"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
