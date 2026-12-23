"use client";

import { useCallback, useEffect, useState } from "react";
import AdminShell from "@/components/AdminShell";
import { RewindPosterCard } from "@/components/rewind/RewindPosterCard";
import RewindExperience from "@/components/rewind/RewindExperience";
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

type HolidayPreview = {
  audienceCount: number;
  studentCount: number;
  tutorCount: number;
  previewHtml: string | null;
  previewName: string | null;
  /** From the server, not session state — survives a reload, unlike sentCount below. */
  alreadySent: boolean;
  alreadySentCount: number;
};

type Scope = "students" | "tutors";

/**
 * ONE SCOPE'S OWN SEND — its own preview, its own confirm, its own count.
 *
 * Students and tutors get visibly different cards now (gold/orange vs
 * teal/silver — see rewind-holiday-email.ts), so one combined "send to
 * everyone" button risked exactly the mix-up this was built to avoid: an
 * office that only meant to send the student batch firing the tutor one too.
 * Two of these, side by side, means each send is a deliberate, separate
 * click — never a shared action that could reach the wrong group.
 */
function ScopePanel({
  scope,
  label,
  endpoint = "/api/admin/campaigns/rewind/holiday-email",
}: {
  scope: Scope;
  label: string;
  /** Which campaign this panel sends — the holiday email by default, the share nudge route otherwise. */
  endpoint?: string;
}) {
  const [preview, setPreview] = useState<HolidayPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentCount, setSentCount] = useState<number | null>(null);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}?scope=${scope}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load the preview");
      setPreview(await res.json());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the preview");
    } finally {
      setLoading(false);
    }
  }, [scope, endpoint]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const count = scope === "students" ? preview?.studentCount : preview?.tutorCount;

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}?scope=${scope}`, { method: "POST" });
      if (!res.ok) throw new Error("The send did not go through");
      const body = await res.json();
      setSentCount(body.queued ?? 0);
      setConfirming(false);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "The send did not go through");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <h3 className="text-sm font-bold">{label}</h3>

      {error ? (
        <div className="mt-2 rounded-lg border border-red-300 bg-red-50 p-2 text-xs text-red-700">{error}</div>
      ) : null}

      {sentCount !== null ? (
        <div className="mt-3 rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-700">
          Queued for {sentCount}. It'll go out from the email queue over the next few minutes.
        </div>
      ) : preview?.alreadySent && !resending ? (
        <div className="mt-3 rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-700">
          Already sent, to {preview.alreadySentCount}. Clicking "Send to {label.toLowerCase()}" again queues nobody
          twice — it only reaches anyone new since the last send.
          <button
            type="button"
            onClick={() => setResending(true)}
            className="mt-2 block text-[11px] font-bold underline underline-offset-2"
          >
            Send again anyway
          </button>
        </div>
      ) : (
        <>
          <p className="mt-2 text-xs font-semibold text-[var(--foreground)]">
            {loading ? "Counting…" : `Reaches ${count ?? 0}.`}
          </p>
          {preview?.previewName ? (
            <p className="mt-1 text-[11px] text-[var(--muted)]">Preview is {preview.previewName}&apos;s real card.</p>
          ) : null}

          {!confirming ? (
            <button
              type="button"
              disabled={loading || sending || !count}
              onClick={() => setConfirming(true)}
              className="mt-3 w-full rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-bold text-black disabled:opacity-50"
            >
              Send to {label.toLowerCase()}
            </button>
          ) : (
            <div className="mt-3 flex flex-col gap-2">
              <span className="text-xs font-bold text-[var(--foreground)]">Send to all {count}, right now?</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void send()}
                  className="rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60"
                >
                  {sending ? "Sending…" : "Yes, send"}
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => setConfirming(false)}
                  className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {preview?.previewHtml ? (
            <div className="mt-3 overflow-hidden rounded-xl border border-[var(--border)]">
              <iframe
                title={`${label} Wrap email preview`}
                srcDoc={preview.previewHtml}
                className="h-[380px] w-full bg-white"
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * THE HOLIDAY PUSH — the actual fix for "nobody has used this."
 *
 * Reaching the card was gated behind a word game and findable only by
 * stumbling onto /rewind — that gate is gone now, but two weeks of zero
 * reach also means nobody who could have found it did. This sends every
 * student and tutor their own real card directly, while the school is
 * closed and an inbox has room. Students and tutors are separate panels
 * with separate buttons (see ScopePanel) — never one combined action.
 */
function HolidayCampaignPanel() {
  const [testEmail, setTestEmail] = useState("");
  const [testRole, setTestRole] = useState<"student" | "tutor">("student");
  const [testSending, setTestSending] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  async function sendTest() {
    setTestSending(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/admin/campaigns/rewind/holiday-email/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: testEmail, role: testRole }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.sent) throw new Error(body.error || "The test send did not go through");
      setTestResult(`Sent to ${testEmail}${body.sampleName ? ` — ${body.sampleName}'s card, as the sample` : ""}.`);
    } catch (testError) {
      setTestResult(testError instanceof Error ? `Failed: ${testError.message}` : "The test send did not go through");
    } finally {
      setTestSending(false);
    }
  }

  return (
    <section className="rounded-3xl border-2 border-[var(--accent)]/40 bg-gradient-to-br from-[var(--accent)]/10 to-transparent p-6 shadow-sm">
      <h2 className="text-lg font-bold">Send the holiday Wrap email</h2>
      <p className="mt-1 max-w-[60ch] text-sm text-[var(--muted)]">
        One email per person, with their own real card already inside it — "EasyWay is closed for the holidays,
        here's your year." No word game, no hunting for the link. Students and tutors get visibly different cards,
        so they're sent as two separate actions below, never mixed into one.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
        <select
          value={testRole}
          onChange={(e) => setTestRole(e.target.value as "student" | "tutor")}
          className="rounded-lg border border-[var(--border)] bg-transparent px-2 py-1.5 text-sm"
        >
          <option value="student">Student sample</option>
          <option value="tutor">Tutor sample</option>
        </select>
        <input
          type="email"
          value={testEmail}
          onChange={(e) => setTestEmail(e.target.value)}
          placeholder="your@email.com"
          className="min-w-[220px] flex-1 rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 text-sm"
        />
        <button
          type="button"
          disabled={testSending || !testEmail}
          onClick={() => void sendTest()}
          className="rounded-full border border-[var(--accent)]/50 bg-[var(--accent)]/10 px-4 py-1.5 text-sm font-bold text-[var(--accent)] disabled:opacity-50"
        >
          {testSending ? "Sending…" : "Send test to this address"}
        </button>
        {testResult ? <span className="text-xs text-[var(--muted)]">{testResult}</span> : null}
      </div>

      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-start">
        <ScopePanel scope="students" label="Students" />
        <ScopePanel scope="tutors" label="Tutors" />
      </div>
    </section>
  );
}

/**
 * THE SHARE NUDGE — a different email, only for whoever hasn't shared yet.
 *
 * The holiday send above reached everyone; very few of those opens turned
 * into an actual share, which is the number this campaign exists to move.
 * This panel sends a second, deliberately different email (bold single-stat
 * design, Spotify-Wrapped style — see rewind-share-nudge-email.ts) only to
 * people with no "shared" RewindEvent yet — the audience filter lives
 * server-side (share-nudge/route.ts), so anyone who already posted theirs is
 * never bothered twice.
 */
function ShareNudgeCampaignPanel() {
  const [testEmail, setTestEmail] = useState("");
  const [testRole, setTestRole] = useState<"student" | "tutor">("student");
  const [testSending, setTestSending] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  async function sendTest() {
    setTestSending(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/admin/campaigns/rewind/share-nudge/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: testEmail, role: testRole }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.sent) throw new Error(body.error || "The test send did not go through");
      setTestResult(`Sent to ${testEmail}${body.sampleName ? ` — ${body.sampleName}'s card, as the sample` : ""}.`);
    } catch (testError) {
      setTestResult(testError instanceof Error ? `Failed: ${testError.message}` : "The test send did not go through");
    } finally {
      setTestSending(false);
    }
  }

  return (
    <section className="rounded-3xl border-2 border-[#E91E8C]/40 bg-gradient-to-br from-[#E91E8C]/10 to-transparent p-6 shadow-sm">
      <h2 className="text-lg font-bold">Send the share nudge</h2>
      <p className="mt-1 max-w-[60ch] text-sm text-[var(--muted)]">
        A different email, only for people who haven't shared yet — one real, flattering stat as the whole headline
        (Spotify-Wrapped style), and a single tap straight back to their own card, ready to post. Anyone who has
        already shared is automatically left out, so this never repeats itself at them.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
        <select
          value={testRole}
          onChange={(e) => setTestRole(e.target.value as "student" | "tutor")}
          className="rounded-lg border border-[var(--border)] bg-transparent px-2 py-1.5 text-sm"
        >
          <option value="student">Student sample</option>
          <option value="tutor">Tutor sample</option>
        </select>
        <input
          type="email"
          value={testEmail}
          onChange={(e) => setTestEmail(e.target.value)}
          placeholder="your@email.com"
          className="min-w-[220px] flex-1 rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 text-sm"
        />
        <button
          type="button"
          disabled={testSending || !testEmail}
          onClick={() => void sendTest()}
          className="rounded-full border border-[#E91E8C]/50 bg-[#E91E8C]/10 px-4 py-1.5 text-sm font-bold text-[#E91E8C] disabled:opacity-50"
        >
          {testSending ? "Sending…" : "Send test to this address"}
        </button>
        {testResult ? <span className="text-xs text-[var(--muted)]">{testResult}</span> : null}
      </div>

      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-start">
        <ScopePanel scope="students" label="Students" endpoint="/api/admin/campaigns/rewind/share-nudge" />
        <ScopePanel scope="tutors" label="Tutors" endpoint="/api/admin/campaigns/rewind/share-nudge" />
      </div>
    </section>
  );
}

/**
 * Live, read-only look at someone else's Wrap — recomputed fresh via
 * /api/admin/campaigns/rewind/preview (not the frozen snapshot "View card"
 * shows), rendered through the real RewindExperience in its `readOnly` mode
 * so nothing is tracked, shared, or downloaded on their behalf.
 */
function RemoteViewModal({ person, onClose }: { person: Person; onClose: () => void }) {
  const [data, setData] = useState<RewindData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    fetch(`/api/admin/campaigns/rewind/preview?userId=${encodeURIComponent(person.userId)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(res.status === 404 ? "Nothing to show yet" : "Could not load their Wrap");
        const body = await res.json();
        if (!cancelled) setData(body.data as RewindData);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load their Wrap");
      });
    return () => {
      cancelled = true;
    };
  }, [person.userId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onClick={onClose}>
      <div
        className="flex h-[640px] max-h-[85vh] w-full max-w-[400px] flex-col overflow-hidden rounded-3xl border border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between bg-[#0b0b0c] px-4 py-2.5">
          <p className="text-xs font-semibold text-white/70">
            Remote view · {person.name} <span className="text-white/35">(read only)</span>
          </p>
          <button type="button" onClick={onClose} className="rounded-full border border-white/20 px-3 py-1 text-xs font-semibold text-white">
            Close
          </button>
        </div>
        <div className="flex-1 bg-[#0b0b0c]">
          {error ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-white/60">{error}</div>
          ) : data ? (
            <RewindExperience data={data} readOnly />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-white/40">Loading…</div>
          )}
        </div>
      </div>
    </div>
  );
}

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
  const [remoteViewPerson, setRemoteViewPerson] = useState<Person | null>(null);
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
        <p className="text-sm text-[var(--muted)]">Reading the Wrap campaign…</p>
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
            EasyWay Wrap campaign
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Every student and tutor who reached their card, and who actually put it on their own status.
          </p>
        </div>

        <HolidayCampaignPanel />
        <ShareNudgeCampaignPanel />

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
                    <div className="flex justify-end gap-2">
                      {person.card ? (
                        <button
                          type="button"
                          onClick={() => setOpenCard(person)}
                          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                        >
                          View card
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setRemoteViewPerson(person)}
                        className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                        title="See their live Wrap today, read only — nothing here is recorded against their account"
                      >
                        Remote view
                      </button>
                    </div>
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

      {remoteViewPerson ? (
        <RemoteViewModal person={remoteViewPerson} onClose={() => setRemoteViewPerson(null)} />
      ) : null}
    </AdminShell>
  );
}
