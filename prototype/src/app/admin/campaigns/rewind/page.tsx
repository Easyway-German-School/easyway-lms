"use client";

import { useCallback, useEffect, useState } from "react";
import AdminShell from "@/components/AdminShell";
import { RewindPosterCard } from "@/components/rewind/RewindPosterCard";
import { SparklesIcon } from "@/components/icons";
import type { RewindData } from "@/lib/rewind";

/**
 * THE REWIND CAMPAIGN — watching the thing actually spread.
 *
 * Every card is somebody's own WhatsApp status or Instagram story, with the
 * school's name on it by design. This is the office's one place to see it
 * happening: who reached their card, who actually posted it, and the exact
 * poster each one put out — not a live recomputation, a frozen copy of what
 * they really saw and shared (see the RewindEvent model's doc comment).
 */

type Person = {
  userId: string;
  name: string;
  role: string;
  generatedAt: string | null;
  shareCount: number;
  lastSharedAt: string | null;
  lastSharedMethod: string | null;
  card: RewindData | null;
};

type Campaign = {
  totals: { generated: number; shared: number; totalShares: number };
  people: Person[];
};

function ago(iso: string | null) {
  if (!iso) return "—";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export default function RewindCampaignPage() {
  const [data, setData] = useState<Campaign | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openCard, setOpenCard] = useState<Person | null>(null);
  const [filter, setFilter] = useState<"all" | "shared" | "generatedOnly">("all");

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/campaigns/rewind", { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 403 ? "You do not have access to the growth campaign view" : "Could not load the campaign");
      setData(await res.json());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the campaign");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <AdminShell>
        <p className="text-sm text-[var(--muted)]">Reading the Rewind campaign…</p>
      </AdminShell>
    );
  }

  if (error && !data) {
    return (
      <AdminShell>
        <div className="rounded-3xl border border-red-300 bg-red-50 p-6 text-sm text-red-700">
          {error}
          <button type="button" onClick={() => void load()} className="ml-3 font-bold underline">
            Retry
          </button>
        </div>
      </AdminShell>
    );
  }

  if (!data) return null;
  const people = data.people.filter((p) => {
    if (filter === "shared") return p.shareCount > 0;
    if (filter === "generatedOnly") return p.shareCount === 0;
    return true;
  });

  return (
    <AdminShell>
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--foreground)]">
            <SparklesIcon className="h-6 w-6 text-[var(--accent)]" />
            EasyWay Rewind campaign
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Every student and tutor who reached their card, and who actually put it on their own status.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-4 sm:max-w-md">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-4">
            <p className="text-2xl font-bold text-[var(--foreground)]">{data.totals.generated}</p>
            <p className="text-xs text-[var(--muted)]">reached their card</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-4">
            <p className="text-2xl font-bold text-emerald-700">{data.totals.shared}</p>
            <p className="text-xs text-[var(--muted)]">actually shared</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-4">
            <p className="text-2xl font-bold text-[var(--accent)]">{data.totals.totalShares}</p>
            <p className="text-xs text-[var(--muted)]">total shares</p>
          </div>
        </div>

        <div className="flex gap-2">
          {([
            ["all", "Everyone"],
            ["shared", "Shared"],
            ["generatedOnly", "Reached it, didn't share"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                filter === key ? "bg-[var(--accent)] text-black" : "border border-[var(--border)] text-[var(--muted)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto rounded-2xl border border-[var(--border)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--surface-alt)] text-xs uppercase tracking-wide text-[var(--muted)]">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Reached card</th>
                <th className="px-4 py-3">Shares</th>
                <th className="px-4 py-3">Last shared</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {people.map((person) => (
                <tr key={person.userId} className="border-t border-[var(--border)]/60">
                  <td className="px-4 py-3 font-medium text-[var(--foreground)]">{person.name}</td>
                  <td className="px-4 py-3 capitalize text-[var(--muted)]">{person.role}</td>
                  <td className="px-4 py-3 text-[var(--muted)]">{ago(person.generatedAt)}</td>
                  <td className="px-4 py-3">
                    {person.shareCount > 0 ? (
                      <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                        {person.shareCount}×
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">0</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[var(--muted)]">
                    {person.lastSharedAt ? `${ago(person.lastSharedAt)} · ${person.lastSharedMethod}` : "—"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {person.card ? (
                      <button
                        type="button"
                        onClick={() => setOpenCard(person)}
                        className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                      >
                        View card
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {people.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-[var(--muted)]">
                    Nobody here yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {openCard && openCard.card ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
          onClick={() => setOpenCard(null)}
        >
          <div className="flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <RewindPosterCard data={openCard.card} />
            <p className="text-sm font-semibold text-white">{openCard.name}</p>
            <button
              type="button"
              onClick={() => setOpenCard(null)}
              className="rounded-full border border-white/20 px-4 py-1.5 text-xs font-semibold text-white"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
