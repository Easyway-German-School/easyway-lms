"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConfirmedSession as useSession } from "@/lib/useConfirmedSession";
import BrandLoader from "@/components/BrandLoader";
import RewindExperience from "@/components/rewind/RewindExperience";
import type { RewindData } from "@/lib/rewind";

export default function RewindPage() {
  const { status } = useSession();
  const router = useRouter();
  const [data, setData] = useState<RewindData | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (status === "unauthenticated") router.push("/auth/signin");
    if (status !== "authenticated") return;
    let cancelled = false;
    void fetch("/api/rewind", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((body) => {
        if (!cancelled) setData(body.data as RewindData);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [status, router]);

  if (status === "loading" || status === "unauthenticated" || (!data && !error)) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#0b0b0c]">
        <BrandLoader />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-[#0b0b0c] px-6 text-center text-white">
        <p className="text-lg font-bold">Your Rewind isn't ready yet</p>
        <p className="max-w-[32ch] text-sm text-white/60">
          Come back once you've had a few classes on record — there's nothing to look back on yet.
        </p>
        <Link href="/dashboard" className="mt-2 text-sm font-bold text-[var(--accent)] underline">
          Back to dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="h-dvh bg-[#0b0b0c]">
      <RewindExperience data={data} />
    </div>
  );
}
