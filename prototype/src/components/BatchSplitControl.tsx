"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { availableBatchOptions } from "@/lib/intake";
import { MONTH_NAMES } from "@/lib/batch";
import { OFFERED_LEVELS } from "@/lib/levels";
import { TIME_SLOTS, slotLabel } from "@/lib/class-times";
import {
  DEFAULT_SPLIT_BRANCH,
  SET_CAPACITIES,
  cohortBaseLabel,
  isSplittingEnabledFor,
  type BatchSplitOverride,
  type BranchSplitDefaults,
  type SetCounts,
} from "@/lib/batch-splitting";

type Props = {
  compact?: boolean;
};

type BranchOption = { id: string; name: string };

const overrideKey = (row: BatchSplitOverride) =>
  `${row.batch}|${row.year}|${row.level}|${row.sessionSlot}|${row.branch.toLowerCase()}`;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Could not load batch splitting settings.";
}

export default function BatchSplitControl({ compact = false }: Props) {
  const batches = useMemo(() => availableBatchOptions(), []);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [branchDefaults, setBranchDefaults] = useState<BranchSplitDefaults>({});
  const [overrides, setOverrides] = useState<BatchSplitOverride[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingBranch, setSavingBranch] = useState<string | null>(null);
  const [savingOverride, setSavingOverride] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [batchKey, setBatchKey] = useState(
    () => `${batches[0]?.value ?? MONTH_NAMES[new Date().getMonth()]}|${batches[0]?.year ?? new Date().getFullYear()}`,
  );
  const [level, setLevel] = useState("A1");
  const [sessionSlot, setSessionSlot] = useState<(typeof TIME_SLOTS)[number]>("morning");
  const [branchChoice, setBranchChoice] = useState<string>("");
  const [counts, setCounts] = useState<SetCounts | null>(null);
  const [countsLoading, setCountsLoading] = useState(false);

  const selectedBatch = batches.find((option) => `${option.value}|${option.year}` === batchKey) ?? batches[0];
  const selectedBranch = branches.find((branch) => branch.id === branchChoice) ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [branchesRes, settingsRes] = await Promise.all([
        fetch("/api/branches", { cache: "no-store" }),
        fetch("/api/admin/settings/batch-splitting", { cache: "no-store" }),
      ]);
      const branchesData = await branchesRes.json().catch(() => null);
      const nextBranches: BranchOption[] = Array.isArray(branchesData?.branches)
        ? branchesData.branches
            .filter((b: unknown): b is BranchOption => Boolean(b) && typeof (b as BranchOption).name === "string")
            .map((b: BranchOption) => ({ id: b.id, name: b.name }))
        : [];
      setBranches(nextBranches);
      if (!branchChoice && nextBranches[0]) setBranchChoice(nextBranches[0].id);

      const settingsData = await settingsRes.json().catch(() => null);
      if (!settingsRes.ok) {
        throw new Error((settingsData as { error?: string } | null)?.error || "Could not load batch splitting settings.");
      }
      setBranchDefaults((settingsData?.branchDefaults as BranchSplitDefaults) ?? {});
      setOverrides(Array.isArray(settingsData?.overrides) ? settingsData.overrides : []);
      setMessage(null);
    } catch (error) {
      setMessage({ tone: "error", text: errorMessage(error) });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadCounts = useCallback(async () => {
    if (!selectedBatch || !selectedBranch) {
      setCounts(null);
      return;
    }
    setCountsLoading(true);
    try {
      const params = new URLSearchParams({
        batch: selectedBatch.value,
        year: String(selectedBatch.year),
        level,
        sessionSlot,
        branchId: selectedBranch.id,
      });
      const response = await fetch(`/api/admin/settings/batch-splitting/counts?${params.toString()}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.counts) setCounts(data.counts);
      else setCounts(null);
    } catch {
      setCounts(null);
    } finally {
      setCountsLoading(false);
    }
  }, [selectedBatch, selectedBranch, level, sessionSlot]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  const saveBranchDefaults = useCallback(
    async (next: BranchSplitDefaults) => {
      setMessage(null);
      try {
        const response = await fetch("/api/admin/settings/batch-splitting", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ branchDefaults: next }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error((data as { error?: string } | null)?.error || "Could not save.");
        setBranchDefaults((data?.branchDefaults as BranchSplitDefaults) ?? next);
        setMessage({ tone: "ok", text: "Branch defaults updated." });
      } catch (error) {
        setMessage({ tone: "error", text: errorMessage(error) });
      } finally {
        setSavingBranch(null);
      }
    },
    [],
  );

  const saveOverrides = useCallback(
    async (next: BatchSplitOverride[], confirmation: string) => {
      if (!window.confirm(confirmation)) return;
      setSavingOverride(true);
      setMessage(null);
      try {
        const response = await fetch("/api/admin/settings/batch-splitting", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ overrides: next }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error((data as { error?: string } | null)?.error || "Could not save.");
        setOverrides(Array.isArray(data?.overrides) ? data.overrides : next);
        setMessage({ tone: "ok", text: "Batch splitting updated." });
        void loadCounts();
      } catch (error) {
        setMessage({ tone: "error", text: errorMessage(error) });
      } finally {
        setSavingOverride(false);
      }
    },
    [loadCounts],
  );

  const currentlySplitting =
    selectedBatch && selectedBranch
      ? isSplittingEnabledFor(branchDefaults, overrides, {
          batch: selectedBatch.value,
          year: selectedBatch.year,
          level,
          sessionSlot,
          branch: selectedBranch.name,
        })
      : false;

  const baseLabel =
    selectedBatch && selectedBranch
      ? cohortBaseLabel({ batch: selectedBatch.value, year: selectedBatch.year, level, sessionSlot, branch: selectedBranch.name })
      : "";

  return (
    <section className={`rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-sm ${compact ? "p-4 sm:p-5" : "p-6"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--foreground)]">Batch splitting — Set A / Set B</h2>
          <p className="mt-1 max-w-3xl text-sm text-[var(--muted)]">
            A split cohort fills {SET_CAPACITIES.map((tier) => `Set ${tier.set} to ${tier.capacity}`).join(", then ")}, then reads
            as full to new signups — exactly like a manually closed slot. Students never see their own set; this is purely how the
            office and tutors tell the sets apart. {DEFAULT_SPLIT_BRANCH} splits by default — every other branch does not, until it
            is turned on below.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--foreground)] disabled:opacity-50"
        >
          {loading ? "Loading..." : "Refresh"}
        </button>
      </div>

      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={`mt-3 text-sm font-medium ${message.tone === "ok" ? "text-emerald-700" : "text-red-700"}`}>
          {message.text}
        </p>
      )}

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <h3 className="text-sm font-bold text-[var(--foreground)]">Which branches split by default</h3>
        <p className="mt-1 text-xs text-[var(--muted)]">A specific batch/level/session can still override this below.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {branches.map((branch) => {
            const explicit = branchDefaults[branch.name];
            const effective = explicit ?? branch.name.toLowerCase() === DEFAULT_SPLIT_BRANCH.toLowerCase();
            return (
              <button
                key={branch.id}
                type="button"
                disabled={savingBranch !== null}
                onClick={() => {
                  setSavingBranch(branch.name);
                  void saveBranchDefaults({ ...branchDefaults, [branch.name]: !effective });
                }}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                  effective
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]"
                    : "border-[var(--border)] text-[var(--foreground)]"
                }`}
              >
                {savingBranch === branch.name ? "Saving..." : `${branch.name}: ${effective ? "Splits" : "Does not split"}`}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <h3 className="text-sm font-bold text-[var(--foreground)]">Turn splitting on or off for one cohort</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-sm font-medium text-[var(--foreground)]">
            Branch
            <select value={branchChoice} onChange={(event) => setBranchChoice(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2">
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-[var(--foreground)]">
            Batch
            <select value={batchKey} onChange={(event) => setBatchKey(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2">
              {batches.map((option) => (
                <option key={`${option.value}|${option.year}`} value={`${option.value}|${option.year}`}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-[var(--foreground)]">
            Level
            <select value={level} onChange={(event) => setLevel(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2">
              {OFFERED_LEVELS.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-[var(--foreground)]">
            Session
            <select value={sessionSlot} onChange={(event) => setSessionSlot(event.target.value as (typeof TIME_SLOTS)[number])} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2">
              {TIME_SLOTS.map((slot) => <option key={slot} value={slot}>{slotLabel(slot)}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="button"
              disabled={!selectedBatch || !selectedBranch || savingOverride}
              onClick={() => {
                if (!selectedBatch || !selectedBranch) return;
                const row: BatchSplitOverride = {
                  batch: selectedBatch.value,
                  year: selectedBatch.year,
                  level,
                  sessionSlot,
                  branch: selectedBranch.name,
                  enabled: !currentlySplitting,
                };
                const next = [...overrides.filter((item) => overrideKey(item) !== overrideKey(row)), row];
                void saveOverrides(
                  next,
                  `${currentlySplitting ? "Turn OFF" : "Turn ON"} Set A/Set B splitting for ${baseLabel} at ${selectedBranch.name}?`,
                );
              }}
              className="w-full rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {savingOverride ? "Saving..." : currentlySplitting ? "Turn splitting OFF" : "Turn splitting ON"}
            </button>
          </div>
        </div>

        <p className="mt-3 text-sm text-[var(--muted)]">
          {baseLabel ? (
            <>
              <span className="font-semibold text-[var(--foreground)]">{baseLabel}</span> is currently{" "}
              <span className={currentlySplitting ? "font-semibold text-[var(--accent-strong)]" : ""}>
                {currentlySplitting ? "split into Set A / Set B" : "not split"}
              </span>
              {currentlySplitting && (
                <>
                  {" — "}
                  {countsLoading
                    ? "loading counts..."
                    : counts
                      ? SET_CAPACITIES.map((tier) => `Set ${tier.set} ${counts[tier.set] ?? 0}/${tier.capacity}`).join(" · ")
                      : "counts unavailable"}
                </>
              )}
              .
            </>
          ) : null}
        </p>
      </div>

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <h3 className="text-sm font-bold text-[var(--foreground)]">Per-cohort overrides</h3>
        {overrides.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--muted)]">{loading ? "Loading..." : "No cohort has an override — every branch follows its default above."}</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--border)]">
            {overrides.map((row) => (
              <li key={overrideKey(row)} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <span className="font-medium text-[var(--foreground)]">
                  {row.batch} {row.year} · {row.level} · {slotLabel(row.sessionSlot as (typeof TIME_SLOTS)[number])} · {row.branch} —{" "}
                  <span className={row.enabled ? "font-bold text-[var(--accent-strong)]" : "text-[var(--muted)]"}>
                    {row.enabled ? "Splitting ON" : "Splitting OFF"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void saveOverrides(
                      overrides.filter((item) => overrideKey(item) !== overrideKey(row)),
                      `Remove this override for ${row.batch} ${row.year} ${row.level} ${row.sessionSlot} (${row.branch})? It will go back to following ${row.branch}'s branch default.`,
                    )
                  }
                  disabled={savingOverride}
                  className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-semibold text-[var(--foreground)] disabled:opacity-50"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
