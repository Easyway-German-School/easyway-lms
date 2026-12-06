"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";

import AdminShell from "@/components/AdminShell";
import { naira } from "@/lib/finance/receivables";
import { ArrowLeftIcon, ClockIcon, SparklesIcon } from "@/components/icons";

/**
 * STUDENT INTELLIGENCE — one student's whole pattern, read-only.
 *
 * The office's deep-dive counterpart to Remote View (which stays narrow and
 * real-time, for a phone call in progress). This loads once: how the student
 * learns, what they have actually mastered, every payment and which package
 * they have run with the most, and the long activity trail behind all of it.
 */

type Intelligence = {
  identity: {
    id: string;
    studentCode: string | null;
    name: string;
    level: string;
    status: string;
    pathway: string;
    classType: string;
    deliveryMode: string | null;
    branch: string | null;
    tutor: string | null;
    joinedAt: string;
  };
  goal: {
    examReadiness: number;
    germanyGoal: string | null;
    germanyGoalNote: string | null;
    germanyGoalSetAt: string | null;
  };
  optedOut: boolean;
  behaviour: {
    archetype: string;
    summary: string;
    engagementScore: number;
    riskScore: number;
    predictability: number;
    sessionsPerWeek: number;
    avgSessionMinutes: number;
    daysSinceSeen: number | null;
    peakHourLabel: string | null;
    currentStreak: number;
    longestStreak: number;
    totalMinutes: number;
    areaMix: Array<{ area: string; share: number }>;
  } | null;
  skills: Array<{ skill: string; mastery: number | null; attempts: number; lastActivityAt: string | null }>;
  money: {
    packageBreakdown: Array<{ category: string; count: number; total: number }>;
    payments: Array<{ id: string; amount: number; currency: string; method: string; description: string | null; level: string | null; at: string }>;
  } | null;
  trail: Array<{ id: string; area: string; action: string; path: string | null; detail: string | null; hourLabel: string | null; seconds: number; at: string }>;
};

function clock(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-5">
      <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-[var(--muted)]">{title}</h2>
      {children}
    </div>
  );
}

export default function StudentIntelligencePage() {
  const params = useParams<{ id: string }>();
  const id = params?.id as string;
  const [data, setData] = useState<Intelligence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const response = await fetch(`/api/admin/students/${id}/intelligence`, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(response.status === 403 ? "You do not have access to student records" : "Could not load this student's pattern");
      }
      setData(await response.json());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this student's pattern");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <AdminShell>
        <p className="text-sm text-[var(--muted)]">Reading this student&apos;s whole pattern…</p>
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
  const { identity, goal, optedOut, behaviour, skills, money, trail } = data;

  return (
    <AdminShell>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/admin/students/${identity.id}`}
            className="flex items-center gap-1 text-sm font-semibold text-[var(--muted)] transition hover:text-[var(--foreground)]"
          >
            <ArrowLeftIcon className="h-4 w-4" /> Back to {identity.name.split(" ")[0]}&apos;s file
          </Link>
          <Link
            href={`/admin/students/${identity.id}/remote`}
            className="text-sm font-semibold text-[var(--accent)] underline"
          >
            Open Remote View instead
          </Link>
        </div>

        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--foreground)]">
            <SparklesIcon className="h-6 w-6 text-[var(--accent)]" />
            {identity.name}&apos;s pattern
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {identity.studentCode ?? "No code"} · {identity.level} · {identity.pathway} · {identity.branch ?? "No branch"}
            {identity.tutor ? ` · tutored by ${identity.tutor}` : ""} · joined {clock(identity.joinedAt)}
          </p>
        </div>

        {optedOut ? (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
            This student has opted out of behavioural analytics — no activity pattern is shown, by their own choice.
          </div>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-2">
          {behaviour ? (
            <Card title="How they learn">
              <p className="text-sm text-[var(--foreground)]">{behaviour.summary}</p>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-[var(--muted)]">Archetype</dt><dd className="font-semibold">{behaviour.archetype}</dd></div>
                <div><dt className="text-xs text-[var(--muted)]">Engagement</dt><dd className="font-semibold">{behaviour.engagementScore}/100</dd></div>
                <div><dt className="text-xs text-[var(--muted)]">Risk</dt><dd className="font-semibold">{behaviour.riskScore}/100</dd></div>
                <div><dt className="text-xs text-[var(--muted)]">Best hour</dt><dd className="font-semibold">{behaviour.peakHourLabel ?? "—"}</dd></div>
                <div><dt className="text-xs text-[var(--muted)]">Streak</dt><dd className="font-semibold">{behaviour.currentStreak}d (best {behaviour.longestStreak}d)</dd></div>
                <div><dt className="text-xs text-[var(--muted)]">Last seen</dt><dd className="font-semibold">{behaviour.daysSinceSeen === null ? "—" : `${behaviour.daysSinceSeen}d ago`}</dd></div>
              </dl>
              {behaviour.areaMix.length > 0 ? (
                <div className="mt-4">
                  <p className="text-xs uppercase tracking-wide text-[var(--muted)]">Where their time goes</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {behaviour.areaMix.map((row) => (
                      <span key={row.area} className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]">
                        {row.area} · {Math.round(row.share * 100)}%
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </Card>
          ) : null}

          <Card title="What they've mastered">
            {skills.some((s) => s.attempts > 0) ? (
              <ul className="flex flex-col gap-2">
                {skills.map((row) => (
                  <li key={row.skill} className="flex items-center justify-between gap-3">
                    <span className="text-sm capitalize text-[var(--foreground)]">{row.skill}</span>
                    {row.attempts > 0 ? (
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-28 overflow-hidden rounded-full bg-[var(--surface)]">
                          <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.round(row.mastery ?? 0)}%` }} />
                        </span>
                        <span className="w-10 text-right text-xs font-semibold text-[var(--muted)]">{Math.round(row.mastery ?? 0)}</span>
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">No graded evidence yet</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">No AI-graded work (pronunciation, essays, assignments) yet.</p>
            )}
          </Card>

          <Card title="Germany goal & exam readiness">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-[var(--muted)]">Exam readiness</dt><dd className="font-semibold">{goal.examReadiness}%</dd></div>
              <div><dt className="text-xs text-[var(--muted)]">Goal</dt><dd className="font-semibold">{goal.germanyGoal ?? "Not set"}</dd></div>
            </dl>
            {goal.germanyGoalNote ? <p className="mt-3 text-sm text-[var(--foreground)]">{goal.germanyGoalNote}</p> : null}
            {goal.germanyGoalSetAt ? <p className="mt-1 text-xs text-[var(--muted)]">Set {clock(goal.germanyGoalSetAt)}</p> : null}
          </Card>

          {money ? (
            <Card title="What they've actually paid for">
              {money.packageBreakdown.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {money.packageBreakdown.map((row) => (
                    <li key={row.category} className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-[var(--foreground)]">{row.category} <span className="text-xs text-[var(--muted)]">× {row.count}</span></span>
                      <span className="font-semibold">{naira(row.total)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--muted)]">No received payments on record.</p>
              )}
            </Card>
          ) : null}
        </div>

        {money && money.payments.length > 0 ? (
          <Card title="Payment history">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-[var(--muted)]">
                  <tr>
                    <th className="py-1.5 pr-4">Date</th>
                    <th className="py-1.5 pr-4">What for</th>
                    <th className="py-1.5 pr-4">Level</th>
                    <th className="py-1.5 pr-4">Method</th>
                    <th className="py-1.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {money.payments.map((p) => (
                    <tr key={p.id} className="border-t border-[var(--border)]/50">
                      <td className="py-1.5 pr-4 text-[var(--muted)]">{clock(p.at)}</td>
                      <td className="py-1.5 pr-4">{p.description || "—"}</td>
                      <td className="py-1.5 pr-4 text-[var(--muted)]">{p.level || "—"}</td>
                      <td className="py-1.5 pr-4 text-[var(--muted)] capitalize">{p.method}</td>
                      <td className="py-1.5 text-right font-semibold">{naira(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null}

        {trail.length > 0 ? (
          <Card title="Every move (most recent 150)">
            <ul className="flex flex-col gap-1.5">
              {trail.map((row) => (
                <li key={row.id} className="flex items-center gap-3 border-b border-[var(--border)]/40 pb-1.5 text-sm last:border-0">
                  <ClockIcon className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                  <span className="w-36 shrink-0 text-xs text-[var(--muted)]">{clock(row.at)}</span>
                  <span className="font-medium text-[var(--foreground)]">{row.area}</span>
                  <span className="text-[var(--muted)]">{row.action}</span>
                  {row.path ? <span className="truncate text-xs text-[var(--muted)]">{row.path}</span> : null}
                  <span className="ml-auto shrink-0 text-xs text-[var(--muted)]">{row.seconds}s</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </AdminShell>
  );
}
