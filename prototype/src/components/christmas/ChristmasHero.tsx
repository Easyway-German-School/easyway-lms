"use client";

import { useSession } from "next-auth/react";
import { useState } from "react";
import Mascot, { type MascotMood } from "@/components/Mascot";
import ChristmasCard from "@/components/christmas/ChristmasCard";
import { SnowBank, SnowScene } from "@/components/christmas/ChristmasDecor";
import ChristmasDialog from "@/components/christmas/ChristmasDialog";
import { isChristmasSeason, seasonGreeting } from "@/lib/christmas";

type Portal = "student" | "tutor" | "admin" | "parent";

const LINES: Record<Portal, string> = {
  student: "Rest, eat well and enjoy your people. Your German will be right here when you get back.",
  tutor: "Thank you for every class you taught this year. Enjoy the break, you earned it.",
  admin: "Thank you for keeping the whole school running this year. Enjoy the day.",
  parent: "Thank you for trusting us with your family's German this year. Enjoy the day together.",
};

/** A different Becca for each portal. */
const POSES: Record<Portal, MascotMood> = { student: "cocky", tutor: "presenting", admin: "celebrating", parent: "greeting" };

/** The Christmas card at the top of each portal's home page. */
export default function ChristmasHero({ portal, className = "" }: { portal: Portal; className?: string }) {
  const { data: session } = useSession();
  const [cardOpen, setCardOpen] = useState(false);
  if (!isChristmasSeason()) return null;

  const { german, english } = seasonGreeting();
  const user = session?.user as { id?: string; email?: string | null; name?: string | null } | undefined;
  const who = user?.id ?? user?.email;
  const first = session?.user?.name?.trim().split(/\s+/)[0];

  return (
    <section className={className} aria-label={english}>
      <div className="xmas-night relative isolate min-h-[11rem] overflow-hidden rounded-[28px] text-white shadow-[0_14px_28px_-18px_rgba(5,40,30,0.7)]">
        {/* Kept to Becca's side: stretched across a wide card, the hills climb over the words. */}
        <SnowScene className="absolute bottom-0 right-0 -z-10 h-auto w-64 [mask-image:linear-gradient(to_right,transparent,black_45%)] sm:w-[26rem]" />
        <div className="relative max-w-[62%] p-5 pb-14 sm:max-w-[65%] sm:p-7 sm:pb-16">
          <p className="text-xs font-semibold text-[#F6D58B]">{english}</p>
          <h2 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">
            {german}
            {first ? `, ${first}` : ""}
          </h2>
          <p className="mt-2 max-w-md text-[13px] leading-relaxed text-white/85 sm:text-[15px]">{LINES[portal]}</p>
          {who && (
            <button
              type="button"
              onClick={() => setCardOpen(true)}
              className="mt-4 rounded-full bg-white px-4 py-2.5 text-sm font-bold text-[#0F6B4A] transition hover:brightness-95 active:scale-[0.97]"
            >
              Get your card
            </button>
          )}
        </div>
        <Mascot mood={POSES[portal]} className="!absolute bottom-1 right-1 h-36 w-36 sm:right-6 sm:h-44 sm:w-56" />
        <SnowBank className="absolute inset-x-0 -bottom-px h-6 w-full sm:h-8" />
      </div>
      {who && (
        <ChristmasDialog open={cardOpen} onClose={() => setCardOpen(false)} labelledBy="christmas-card-title">
          <ChristmasCard who={who} name={user?.name} titleId="christmas-card-title" />
        </ChristmasDialog>
      )}
    </section>
  );
}
