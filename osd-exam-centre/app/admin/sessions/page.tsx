"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import AdminLoader from "@/components/AdminLoader";
import Modal from "@/components/Modal";

// Written/Oral for general sittings; B1 uses the four ÖSD skills (Lesen/Hören/
// Schreiben/Sprechen). Older Written/Oral prices stay editable on any level.
const PARTS = ["written", "oral"] as const;
const B1_MODULES = ["reading", "listening", "writing", "speaking"] as const;

const MODULE_FIELD_LABEL: Record<string, string> = {
  written: "Written",
  oral: "Oral",
  reading: "Lesen",
  listening: "Hören",
  writing: "Schreiben",
  speaking: "Sprechen",
};

// Kept in sync by hand with lib/booking.ts's levelHasIndividualModules — this
// is a client component and lib/booking.ts pulls in server-only deps
// (prisma, payments) that can't go in the client bundle. Only B1 offers
// per-module booking on the public site.
function levelHasIndividualModules(level: string): boolean {
  return level.trim().toUpperCase() === "B1";
}

type LevelSetting = { level: string; enabled: boolean };

type Session = {
  id: string;
  level: string;
  title: string;
  venueName: string;
  venueAddress: string;
  startDate: string;
  endDate: string;
  registrationDeadline: string;
  capacity: number;
  examFormat: string;
  feeWholeExam: number;
  expressFee: number;
  sortOrder: number;
  startTime: string | null;
  arrivalMinutesBefore: number;
  published: boolean;
  displaySeatsRemaining: number | null;
  modulePrices: { module: string; price: number }[];
  _count: { bookings: number };
};

const emptyForm = {
  level: "B2", title: "", venueName: "Easyway German Language School, Ikeja", venueAddress: "",
  startDate: "", endDate: "", registrationDeadline: "", capacity: "50", examFormat: "paper", feeWholeExam: "",
  startTime: "09:00", arrivalMinutesBefore: "60", expressFee: "", displaySeatsRemaining: "",
  modulePrices: { written: "", oral: "", reading: "", listening: "", writing: "", speaking: "" } as Record<string, string>,
};

export default function AdminSessionsPage() {
  const router = useRouter();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [levels, setLevels] = useState<LevelSetting[]>([]);
  const [levelBusy, setLevelBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/sessions", { cache: "no-store" });
      if (res.status === 401) { router.push("/admin/login"); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Unable to load sittings");
      setSessions(data.sessions ?? []);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load sittings");
    } finally {
      setLoaded(true);
    }
  }, [router]);

  const loadLevels = useCallback(async () => {
    const res = await fetch("/api/admin/levels", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    setLevels(data.levels ?? []);
  }, []);

  useEffect(() => { load(); loadLevels(); }, [load, loadLevels]);

  async function toggleLevel(level: string, enabled: boolean) {
    setLevelBusy(level);
    try {
      await fetch("/api/admin/levels", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ level, enabled }),
      });
      await loadLevels();
    } finally {
      setLevelBusy(null);
    }
  }

  function startCreate() {
    setForm(emptyForm);
    setEditingId(null);
    setShowForm(true);
  }

  function startEdit(s: Session) {
    setForm({
      level: s.level,
      title: s.title,
      venueName: s.venueName,
      venueAddress: s.venueAddress,
      startDate: s.startDate.slice(0, 10),
      endDate: s.endDate.slice(0, 10),
      registrationDeadline: s.registrationDeadline.slice(0, 10),
      capacity: String(s.capacity),
      examFormat: s.examFormat,
      feeWholeExam: String(s.feeWholeExam),
      startTime: s.startTime ?? "",
      arrivalMinutesBefore: String(s.arrivalMinutesBefore),
      expressFee: s.expressFee ? String(s.expressFee) : "",
      displaySeatsRemaining: s.displaySeatsRemaining !== null ? String(s.displaySeatsRemaining) : "",
      modulePrices: {
        written: "", oral: "", reading: "", listening: "", writing: "", speaking: "",
        ...Object.fromEntries(s.modulePrices.map((m) => [m.module, String(m.price)])),
      },
    });
    setEditingId(s.id);
    setShowForm(true);
  }

  async function saveSession() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/sessions", {
        method: editingId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(editingId ? { ...form, sessionId: editingId } : form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Could not ${editingId ? "update" : "create"} that sitting`);
      setForm(emptyForm);
      setShowForm(false);
      setEditingId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Could not ${editingId ? "update" : "create"} that sitting`);
    } finally {
      setBusy(false);
    }
  }

  async function sittingAction(id: string, action: "complete" | "releaseResults", confirmText: string) {
    if (!window.confirm(confirmText)) return;
    setError("");
    try {
      const res = await fetch(`/api/admin/sessions/${id}/lifecycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "That didn't work");
      window.alert(action === "complete" ? `${data.completed} candidate(s) marked as having completed the exam.` : `${data.released} result notice(s) sent${data.failed ? `, ${data.failed} failed — try again` : ""}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work");
    }
  }

  async function togglePublished(sessionId: string, published: boolean) {
    await fetch("/api/admin/sessions", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, published }),
    });
    await load();
  }

  /** Swap this sitting with its neighbour so the public booking list follows the office's order. */
  async function moveSitting(index: number, direction: -1 | 1) {
    const swapWith = index + direction;
    if (swapWith < 0 || swapWith >= sessions.length) return;
    const next = [...sessions];
    const a = next[index];
    const b = next[swapWith];
    const aOrder = a.sortOrder;
    const bOrder = b.sortOrder;
    // If they somehow share a sortOrder (fresh seed), give them distinct slots.
    const reorder =
      aOrder === bOrder
        ? [
            { id: a.id, sortOrder: index + direction },
            { id: b.id, sortOrder: index },
          ]
        : [
            { id: a.id, sortOrder: bOrder },
            { id: b.id, sortOrder: aOrder },
          ];
    // Optimistic UI so the list doesn't jump after the round-trip.
    next[index] = { ...b, sortOrder: reorder[1].sortOrder };
    next[swapWith] = { ...a, sortOrder: reorder[0].sortOrder };
    setSessions(next);
    await fetch("/api/admin/sessions", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reorder }),
    });
    await load();
  }

  if (!loaded) return <AdminShell><AdminLoader /></AdminShell>;

  return (
    <AdminShell>
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-serif-display text-2xl font-semibold text-[var(--navy)]">Sittings</h1>
            <p className="mt-1 text-xs text-[var(--ink-soft)]">Use ↑ ↓ to set the order candidates see on the booking page (A1 → C2 by default).</p>
          </div>
          <button onClick={startCreate} className="rounded-sm bg-[var(--navy)] px-4 py-2 text-sm font-semibold text-white">
            New sitting
          </button>
        </div>

        {levels.length > 0 && (
          <div className="mt-4 seal-border rounded-sm bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-soft)]">Levels offered publicly</p>
            <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
              Off hides every sitting of that level from the public booking page — sittings, prices and bookings stay intact underneath, this is a visibility switch, not a delete.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {levels.map((l) => (
                <button
                  key={l.level}
                  onClick={() => toggleLevel(l.level, !l.enabled)}
                  disabled={levelBusy === l.level}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold uppercase disabled:opacity-50 ${
                    l.enabled ? "bg-[var(--green-soft)] text-[var(--green)]" : "border border-[var(--line)] text-[var(--ink-soft)]"
                  }`}
                >
                  {l.level} · {l.enabled ? "On" : "Off"}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && !showForm && <p className="mt-4 rounded-sm bg-[var(--red-soft)] px-4 py-3 text-sm text-[var(--red)]">{error}</p>}

        {showForm && (
          <Modal title={editingId ? "Edit sitting" : "New sitting"} onClose={() => { setShowForm(false); setEditingId(null); }} wide>
            {error && <p className="mb-4 rounded-sm bg-[var(--red-soft)] px-3 py-2 text-xs text-[var(--red)]">{error}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <F label="Level" value={form.level} onChange={(v) => setForm({ ...form, level: v })} />
              <F label="Title" value={form.title} onChange={(v) => setForm({ ...form, title: v })} placeholder="ÖSD Zertifikat B2" />
              <F label="Venue name" value={form.venueName} onChange={(v) => setForm({ ...form, venueName: v })} />
              <F label="Venue address" value={form.venueAddress} onChange={(v) => setForm({ ...form, venueAddress: v })} />
              <F label="Start date" type="date" value={form.startDate} onChange={(v) => setForm({ ...form, startDate: v })} />
              <F label="End date" type="date" value={form.endDate} onChange={(v) => setForm({ ...form, endDate: v })} />
              <F label="Registration deadline" type="date" value={form.registrationDeadline} onChange={(v) => setForm({ ...form, registrationDeadline: v })} />
              <F label="Capacity (seats)" type="number" value={form.capacity} onChange={(v) => setForm({ ...form, capacity: v })} />
              <F label="Whole-exam fee (₦)" type="number" value={form.feeWholeExam} onChange={(v) => setForm({ ...form, feeWholeExam: v })} />
              <F label="Express-result fee (₦, blank = not offered)" type="number" value={form.expressFee} onChange={(v) => setForm({ ...form, expressFee: v })} />
              <F label="Exam start time" type="time" value={form.startTime} onChange={(v) => setForm({ ...form, startTime: v })} />
              <F label="Arrive this many minutes before" type="number" value={form.arrivalMinutesBefore} onChange={(v) => setForm({ ...form, arrivalMinutesBefore: v })} />
              <label className="block">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-soft)]">Format</span>
                <select
                  value={form.examFormat}
                  onChange={(e) => setForm({ ...form, examFormat: e.target.value })}
                  className="mt-1 w-full rounded-sm border border-[var(--line)] px-3 py-2 text-sm focus:border-[var(--navy)] focus:outline-none"
                >
                  <option value="paper">Paper</option>
                  <option value="computer">Computer</option>
                </select>
              </label>
            </div>
            <div className="mt-4 rounded-sm border border-[var(--line)] bg-[var(--paper)] p-3">
              <F
                label="Seats-left number shown to the public (blank = show the real count)"
                type="number"
                value={form.displaySeatsRemaining}
                onChange={(v) => setForm({ ...form, displaySeatsRemaining: v })}
                placeholder={`Real count: ${Number(form.capacity) || 50}`}
              />
              <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
                Cosmetic only — never affects how many seats can actually be booked. Useful for a freshly
                opened sitting where &quot;{form.capacity || 50} of {form.capacity || 50} left&quot; reads as empty rather than urgent.
              </p>
            </div>
            {levelHasIndividualModules(form.level) ? (
              <>
                <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-[var(--ink-soft)]">
                  B1 modules — Lesen / Hören / Schreiben / Sprechen
                </p>
                <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
                  Candidates can tick any combination; they pay only for what they select (e.g. ₦50,000 each → ₦200,000 for all four).
                </p>
                <div className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {B1_MODULES.map((m) => (
                    <F
                      key={m}
                      label={MODULE_FIELD_LABEL[m]}
                      type="number"
                      value={form.modulePrices[m]}
                      onChange={(v) => setForm({ ...form, modulePrices: { ...form.modulePrices, [m]: v } })}
                    />
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setForm({
                        ...form,
                        modulePrices: {
                          ...form.modulePrices,
                          reading: "50000",
                          listening: "50000",
                          writing: "50000",
                          speaking: "50000",
                        },
                      });
                    }}
                    className="text-xs font-semibold text-[var(--navy)] underline underline-offset-4"
                  >
                    Set all four to ₦50,000
                  </button>
                  {Number(form.feeWholeExam) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const each = String(Math.round(Number(form.feeWholeExam) / 4));
                        setForm({
                          ...form,
                          modulePrices: {
                            ...form.modulePrices,
                            reading: each,
                            listening: each,
                            writing: each,
                            speaking: each,
                          },
                        });
                      }}
                      className="text-xs font-semibold text-[var(--navy)] underline underline-offset-4"
                    >
                      Split whole fee evenly across four modules
                    </button>
                  )}
                </div>
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-semibold text-[var(--ink-soft)]">Also set Written / Oral prices</summary>
                  <div className="mt-2 grid grid-cols-2 gap-4">
                    {PARTS.map((m) => (
                      <F key={m} label={MODULE_FIELD_LABEL[m]} type="number" value={form.modulePrices[m]} onChange={(v) => setForm({ ...form, modulePrices: { ...form.modulePrices, [m]: v } })} />
                    ))}
                  </div>
                </details>
              </>
            ) : (
              <p className="mt-4 rounded-sm bg-[var(--paper)] p-3 text-xs text-[var(--ink-soft)]">
                {form.level.trim().toUpperCase() || "This level"} — candidates book the whole exam only. Per-module booking is available for B1 alone.
              </p>
            )}
            <button onClick={saveSession} disabled={busy} className="mt-5 rounded-sm bg-[var(--gold)] px-6 py-2.5 text-sm font-semibold text-[var(--navy-deep)] disabled:opacity-40">
              {busy ? "Saving…" : editingId ? "Save changes" : "Create sitting (unpublished)"}
            </button>
          </Modal>
        )}

        <div className="mt-6 space-y-3">
          {sessions.map((s, index) => (
            <div key={s.id} className="seal-border flex flex-wrap items-center justify-between gap-3 rounded-sm bg-white p-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex shrink-0 flex-col gap-1">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => moveSitting(index, -1)}
                    title="Move up"
                    className="rounded-sm border border-[var(--line)] px-2 py-0.5 text-xs font-bold text-[var(--navy)] disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={index === sessions.length - 1}
                    onClick={() => moveSitting(index, 1)}
                    title="Move down"
                    className="rounded-sm border border-[var(--line)] px-2 py-0.5 text-xs font-bold text-[var(--navy)] disabled:opacity-30"
                  >
                    ↓
                  </button>
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--navy)]">{s.title}</p>
                  <p className="text-xs text-[var(--ink-soft)]">
                    {new Date(s.startDate).toLocaleDateString()} · {s.venueName} · {s.examFormat} · {s._count.bookings} booked / {s.capacity} seats · ₦{s.feeWholeExam.toLocaleString()}
                    {s.expressFee > 0 && <> · express ₦{s.expressFee.toLocaleString()}</>}
                    {s.displaySeatsRemaining !== null && (
                      <span className="ml-1 font-semibold text-[var(--navy)]">
                        · showing &quot;{s.displaySeatsRemaining} left&quot; publicly
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => sittingAction(s.id, "complete", "Mark every ADMITTED candidate in this sitting as having completed the exam? Mark no-shows first — they are skipped.")}
                  className="rounded-sm border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-soft)] hover:border-[var(--navy)] hover:text-[var(--navy)]"
                >
                  Exam done
                </button>
                <button
                  onClick={() => sittingAction(s.id, "releaseResults", "ÖSD's official results have arrived. Email every completed candidate that their result is available?")}
                  className="rounded-sm border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-soft)] hover:border-[var(--navy)] hover:text-[var(--navy)]"
                >
                  Release results
                </button>
                <a
                  href={`/api/admin/sessions/${s.id}/roster`}
                  className="rounded-sm border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-soft)] hover:border-[var(--navy)] hover:text-[var(--navy)]"
                >
                  Roster
                </a>
                <button
                  onClick={() => startEdit(s)}
                  className="rounded-sm border border-[var(--line)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-soft)] hover:border-[var(--navy)] hover:text-[var(--navy)]"
                >
                  Edit
                </button>
                <button
                  onClick={() => togglePublished(s.id, !s.published)}
                  className={`rounded-sm px-3 py-1.5 text-xs font-bold uppercase ${s.published ? "bg-[var(--green-soft)] text-[var(--green)]" : "border border-[var(--line)] text-[var(--ink-soft)]"}`}
                >
                  {s.published ? "Published" : "Draft"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AdminShell>
  );
}

function F({ label, value, onChange, type = "text", placeholder }: { label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string }) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-soft)]">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-sm border border-[var(--line)] px-3 py-2 text-sm focus:border-[var(--navy)] focus:outline-none"
      />
    </label>
  );
}
