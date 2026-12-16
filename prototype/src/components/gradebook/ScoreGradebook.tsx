"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ResultReportDocument from "@/components/ResultReportDocument";
import { AlertIcon, CheckIcon, DownloadIcon, EmptyIcon, SearchIcon } from "@/components/icons";
import { downloadFile } from "@/lib/client/download-file";
import {
  ASSIGNMENT_FIELDS,
  ASSIGNMENT_SKILL_MAX,
  assignmentTotal,
  EXAM_FIELDS,
  EXAM_SKILL_MAX_V1,
  EXAM_SKILL_MAX_V2,
  examTotal,
  markFieldsFor,
  maxFor,
  missingCount,
  MOCK_TEST_MAX,
  parseMark,
  reportScores,
  SHEET_SKILLS,
  sheetStatus,
  SKILL_LABELS,
  TEST_FIELDS,
  TEST_SKILL_MAX,
  testTotal,
  type MarkField,
  type ScoringVersion,
  type SheetRow,
  type SheetSkill,
  type SheetStatus,
} from "@/lib/score-sheet";

/**
 * The gradebook, for tutors and for the office.
 *
 * It is the school's paper sheet. Since 2026-12-16 a fresh sheet is Test /40 +
 * Exam /60 per skill (/400 grand total, "v2"); a sheet already in progress
 * before that date keeps its old shape — Assignment /30 + shared Mock test
 * /10 + Mock exam /60 ("v1") — until it is finished. `row.scoringVersion` says
 * which, and the two never mix on one row.
 *
 * Type a mark, it saves. When a row is full, Export shows the result report;
 * Send puts it in the student's hand. Tick several rows (or use "Send all
 * ready") to do the same for many at once.
 *
 * `api` is the route family to talk to. `canEdit` is off for the office, which
 * distributes reports but leaves the marks to the tutor.
 */

const SHORT: Record<SheetSkill, string> = {
  writing: "Write",
  reading: "Read",
  speaking: "Speak",
  listening: "Listen",
};

type StatusFilter = "all" | "ready" | "missing" | "sent";

type SendSummary = { sent: number; incomplete: string[]; unchanged: number; failed: string[] };

const statusOf = (row: SheetRow): SheetStatus => sheetStatus(row.marks, row.scoringVersion, row.sent);
const canSend = (status: SheetStatus) => status === "ready" || status === "changed";

function StatusChip({ row }: { row: SheetRow }) {
  const status = statusOf(row);
  const missing = missingCount(row.marks, row.scoringVersion);
  const total = markFieldsFor(row.scoringVersion).length;
  const [label, tone] = {
    empty: ["No marks typed yet", "text-[var(--muted)]"],
    incomplete: [`${missing} of ${total} marks still empty`, "text-amber-800"],
    ready: ["All marks in. Ready to send.", "text-sky-800"],
    sent: ["Result already sent to the student", "text-emerald-700"],
    changed: ["Marks changed. Send the result again.", "text-orange-800"],
  }[status];
  return (
    <span className={`mt-0.5 block text-xs font-semibold leading-snug ${tone}`}>
      {status === "sent" && <CheckIcon className="mr-1 inline h-3 w-3" />}
      {label}
    </span>
  );
}

function Total({ row }: { row: SheetRow }) {
  const scores = reportScores(row.marks, row.scoringVersion);
  if (!scores) return <span className="text-sm text-[var(--muted)]">—</span>;
  const printed = scores.raw ? `${scores.raw.total}/${scores.raw.maxTotal}` : String(scores.total);
  return (
    <span
      className={`text-base font-black tabular-nums ${scores.passed ? "text-emerald-600" : "text-rose-600"}`}
      title={scores.passed ? "Bestanden" : "Nicht bestanden"}
    >
      {printed}
    </span>
  );
}

/** One mark. Saves when you leave it; Escape puts back what was there. */
function MarkCell({
  row,
  field,
  label,
  canEdit,
  onSave,
  onProblem,
}: {
  row: SheetRow;
  field: MarkField;
  label: string;
  canEdit: boolean;
  onSave: (studentId: string, field: MarkField, value: number | null) => Promise<void>;
  onProblem: (message: string) => void;
}) {
  const value = row.marks[field];
  const text = value === null ? "" : String(value);
  const [draft, setDraft] = useState(text);
  const [bad, setBad] = useState(false);
  const cancelled = useRef(false);

  useEffect(() => setDraft(text), [text]);

  if (!canEdit) {
    return <span className="block py-1.5 text-center text-sm font-semibold tabular-nums">{text || "—"}</span>;
  }

  async function commit() {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (draft.trim() === text) return setBad(false);
    const parsed = parseMark(draft, field, row.scoringVersion);
    if (!parsed.ok) {
      setBad(true);
      onProblem(`${row.name}, ${label}: ${parsed.error}`);
      return;
    }
    setBad(false);
    try {
      await onSave(row.studentId, field, parsed.value);
    } catch {
      setDraft(text);
    }
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-label={`${row.name}, ${label}, out of ${maxFor(field, row.scoringVersion)}`}
      value={draft}
      placeholder="–"
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          cancelled.current = true;
          setDraft(text);
          setBad(false);
          event.currentTarget.blur();
        }
      }}
      className={`w-full min-w-0 rounded-lg border bg-[var(--background)] px-1 py-2 text-center text-sm font-bold tabular-nums text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30 ${
        bad ? "border-rose-500" : "border-[var(--border)] focus:border-[var(--accent)]"
      }`}
    />
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] sm:rounded-3xl">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="min-w-0 truncate text-base font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-semibold">
            Close
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4 sm:p-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

const PRIMARY = "rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-40";
const SECONDARY = "inline-flex items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--foreground)] transition hover:bg-[var(--surface-alt)] disabled:opacity-40";
const FIELD = "min-w-0 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm text-[var(--foreground)]";

export default function ScoreGradebook({ api, canEdit }: { api: string; canEdit: boolean }) {
  const [rows, setRows] = useState<SheetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [batch, setBatch] = useState("all");
  const [branch, setBranch] = useState("all");
  const [status, setStatus] = useState<StatusFilter>("all");

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [sending, setSending] = useState<string[] | null>(null);
  const [resend, setResend] = useState(false);
  const [courseStart, setCourseStart] = useState("");
  const [courseEnd, setCourseEnd] = useState("");
  const [busy, setBusy] = useState(false);

  /** Saves still in flight. Export and Send wait for them. */
  const pending = useRef(new Set<Promise<unknown>>());
  const settle = () => Promise.allSettled([...pending.current]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(api, { cache: "no-store" });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "Could not load the gradebook");
      setRows(payload.rows ?? []);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the gradebook");
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchRow = (studentId: string, change: (row: SheetRow) => SheetRow) =>
    setRows((current) => current.map((row) => (row.studentId === studentId ? change(row) : row)));

  const save = useCallback(
    async (studentId: string, field: MarkField, value: number | null) => {
      const run = (async () => {
        const res = await fetch(api, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ studentId, field, value: value === null ? "" : value }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(payload.error || "That mark did not save. Check your connection and type it again.");
          throw new Error("save failed");
        }
        setError("");
        // Only this one cell: a slower reply for an earlier cell must not undo a later one.
        patchRow(studentId, (row) => ({ ...row, marks: { ...row.marks, [field]: value } }));
      })().catch((saveError) => {
        setError((current) => current || "That mark did not save. Check your connection and type it again.");
        throw saveError;
      });
      pending.current.add(run);
      try {
        await run;
      } finally {
        pending.current.delete(run);
      }
    },
    [api],
  );

  const options = (pick: (row: SheetRow) => string | null) =>
    Array.from(new Set(rows.map(pick).filter((value): value is string => Boolean(value)))).sort();
  const levels = options((row) => row.level);
  const batches = options((row) => row.batch);
  const branches = options((row) => row.branch);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (needle && !`${row.name} ${row.studentCode ?? ""}`.toLowerCase().includes(needle)) return false;
      if (level !== "all" && row.level !== level) return false;
      if (batch !== "all" && row.batch !== batch) return false;
      if (branch !== "all" && row.branch !== branch) return false;
      const state = statusOf(row);
      if (status === "ready") return canSend(state);
      if (status === "missing") return state === "empty" || state === "incomplete";
      if (status === "sent") return state === "sent";
      return true;
    });
  }, [rows, query, level, batch, branch, status]);

  const v2Visible = visible.filter((row) => row.scoringVersion === 2);
  const v1Visible = visible.filter((row) => row.scoringVersion !== 2);
  const readyVisible = visible.filter((row) => canSend(statusOf(row)));
  // A tick only counts while its row is on screen, so nobody is sent to by a filter they forgot.
  const chosen = visible.filter((row) => selected.has(row.studentId));
  const allTicked = visible.length > 0 && chosen.length === visible.length;

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const toggleAll = () => setSelected(allTicked ? new Set() : new Set(visible.map((row) => row.studentId)));

  const dates = () => ({ courseStart: courseStart || null, courseEnd: courseEnd || null });

  async function exportPdf(ids: string[]) {
    setBusy(true);
    setNotice("");
    try {
      await settle();
      await downloadFile(`${api}/pdf`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ studentIds: ids, ...dates() }),
      });
      setError("");
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Export did not work");
    } finally {
      setBusy(false);
    }
  }

  async function send(ids: string[], again: boolean) {
    setBusy(true);
    setNotice("");
    try {
      await settle();
      const res = await fetch(`${api}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ studentIds: ids, resend: again, ...dates() }),
      });
      const payload = (await res.json().catch(() => ({}))) as Partial<SendSummary> & { error?: string };
      if (!res.ok) throw new Error(payload.error || "Sending did not work");
      await load();
      const parts = [`${payload.sent ?? 0} report${payload.sent === 1 ? "" : "s"} sent`];
      if (payload.incomplete?.length) parts.push(`${payload.incomplete.length} skipped, marks not finished`);
      if (payload.unchanged) parts.push(`${payload.unchanged} already up to date`);
      setNotice(`${parts.join(", ")}.`);
      if (payload.failed?.length) setError(`Could not send to: ${payload.failed.join(", ")}. Please try again.`);
      setSelected(new Set());
      closeSend();
      closePreview();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Sending did not work");
      closeSend();
      closePreview();
    } finally {
      setBusy(false);
    }
  }

  // Dates typed for one report must never carry over into the next one.
  const clearDates = useCallback(() => {
    setCourseStart("");
    setCourseEnd("");
  }, []);
  const openPreview = (id: string) => {
    clearDates();
    setPreviewId(id);
  };
  const openSend = (ids: string[]) => {
    clearDates();
    setResend(false);
    setSending(ids);
  };

  const preview = rows.find((row) => row.studentId === previewId) ?? null;
  const previewScores = preview ? reportScores(preview.marks, preview.scoringVersion) : null;

  const sendRows = sending ? rows.filter((row) => sending.includes(row.studentId)) : [];
  const sendReady = sendRows.filter((row) => canSend(statusOf(row)));
  const sendDone = sendRows.filter((row) => statusOf(row) === "sent");
  const sendMissing = sendRows.filter((row) => !reportScores(row.marks, row.scoringVersion));
  const sendCount = sendReady.length + (resend ? sendDone.length : 0);

  const closePreview = useCallback(() => {
    setPreviewId(null);
    clearDates();
  }, [clearDates]);
  const closeSend = useCallback(() => {
    setSending(null);
    clearDates();
  }, [clearDates]);

  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-2xl bg-[var(--surface-alt)]" />
        ))}
      </div>
    );
  }

  const cell = (row: SheetRow, field: MarkField, label: string) => (
    <MarkCell row={row} field={field} label={label} canEdit={canEdit} onSave={save} onProblem={setError} />
  );

  const exportButton = (row: SheetRow) => (
    <button
      type="button"
      onClick={() => openPreview(row.studentId)}
      disabled={!reportScores(row.marks, row.scoringVersion)}
      className="whitespace-nowrap rounded-full border border-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white disabled:border-[var(--border)] disabled:text-[var(--muted)] disabled:opacity-50 disabled:hover:bg-transparent"
    >
      Export
    </button>
  );

  const tick = (row: SheetRow) => (
    <input
      type="checkbox"
      checked={selected.has(row.studentId)}
      onChange={() => toggle(row.studentId)}
      aria-label={`Select ${row.name}`}
      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
    />
  );

  return (
    <div className="min-w-0 space-y-4">
      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-2xl bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-600">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-start gap-2 rounded-2xl bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-700">
          <CheckIcon className="mt-0.5 h-4 w-4 shrink-0" />
          {notice}
        </p>
      )}

      <div className="flex flex-col gap-2.5 lg:flex-row lg:flex-wrap lg:items-center">
        <label className="relative min-w-0 flex-1 lg:max-w-xs">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a student" className={`${FIELD} w-full pl-9`} />
        </label>
        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap">
          {branches.length > 1 && (
            <select value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch" className={`${FIELD} w-full sm:w-auto`}>
              <option value="all">All branches</option>
              {branches.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          )}
          <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Level" className={`${FIELD} w-full sm:w-auto`}>
            <option value="all">All levels</option>
            {levels.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select value={batch} onChange={(e) => setBatch(e.target.value)} aria-label="Batch" className={`${FIELD} w-full sm:w-auto`}>
            <option value="all">All batches</option>
            {batches.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Status" className={`${FIELD} w-full sm:w-auto`}>
            <option value="all">Everyone</option>
            <option value="ready">Ready to send</option>
            <option value="missing">Marks not finished</option>
            <option value="sent">Already sent</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => openSend(readyVisible.map((row) => row.studentId))}
          disabled={readyVisible.length === 0}
          className={`${PRIMARY} lg:ml-auto`}
        >
          Send all ready ({readyVisible.length})
        </button>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] p-10 text-center">
          <EmptyIcon className="mx-auto h-10 w-10 text-[var(--muted)]" />
          <p className="mt-3 text-sm font-semibold text-[var(--foreground)]">
            {rows.length === 0 ? "No students yet" : "No student matches those filters"}
          </p>
        </div>
      ) : (
        <>
          <label className="flex items-center gap-2.5 text-sm font-semibold text-[var(--muted)]">
            <input type="checkbox" checked={allTicked} onChange={toggleAll} className="h-4 w-4 accent-[var(--accent)]" />
            Select all {visible.length}
          </label>

          {v2Visible.length > 0 && (
            <>
              {/* The current sheet: Test /40 + Exam /60 per skill, /400 grand total. */}
              <div className="hidden overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] xl:block">
                <table className="w-full min-w-[920px] table-fixed border-collapse text-sm text-[var(--foreground)]">
                  <colgroup>
                    <col className="w-[22%]" />
                    {SHEET_SKILLS.map((s) => <col key={`t-${s}`} />)}
                    {SHEET_SKILLS.map((s) => <col key={`e-${s}`} />)}
                    <col className="w-[9%]" />
                    <col className="w-[9%]" />
                  </colgroup>
                  <thead className="bg-[var(--surface-alt)] text-xs text-[var(--muted)]">
                    <tr>
                      <th rowSpan={2} className="px-3 py-2 text-left font-bold">Student</th>
                      <th colSpan={4} className="border-l border-[var(--border)] px-2 py-2 font-bold text-[var(--foreground)]">Test /{TEST_SKILL_MAX}</th>
                      <th colSpan={4} className="border-l border-[var(--border)] px-2 py-2 font-bold text-[var(--foreground)]">Exam /{EXAM_SKILL_MAX_V2}</th>
                      <th rowSpan={2} className="border-l border-[var(--border)] px-1 py-2 font-bold text-[var(--foreground)]">Total /400</th>
                      <th rowSpan={2} className="px-1 py-2 font-bold">Report</th>
                    </tr>
                    <tr>
                      {SHEET_SKILLS.map((skill, i) => (
                        <th key={`t-${skill}`} className={`px-1 pb-2 font-semibold ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                          {SHORT[skill]}
                          <span className="block text-[10px] font-normal">/{TEST_SKILL_MAX}</span>
                        </th>
                      ))}
                      {SHEET_SKILLS.map((skill, i) => (
                        <th key={`e-${skill}`} className={`px-1 pb-2 font-semibold ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                          {SHORT[skill]}
                          <span className="block text-[10px] font-normal">/{EXAM_SKILL_MAX_V2}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {v2Visible.map((row) => (
                      <tr key={row.studentId} className="border-t border-[var(--border)]">
                        <td className="px-3 py-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            {tick(row)}
                            <div className="min-w-0">
                              <p className="truncate font-semibold" title={row.name}>{row.name}</p>
                              <p className="truncate text-xs text-[var(--muted)]">{[row.level, row.batch].filter(Boolean).join(" · ")}</p>
                              <StatusChip row={row} />
                            </div>
                          </div>
                        </td>
                        {SHEET_SKILLS.map((skill, i) => (
                          <td key={`t-${skill}`} className={`px-1 py-2 ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                            {cell(row, TEST_FIELDS[skill], `test ${SKILL_LABELS[skill]}`)}
                          </td>
                        ))}
                        {SHEET_SKILLS.map((skill, i) => (
                          <td key={`e-${skill}`} className={`px-1 py-2 ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                            {cell(row, EXAM_FIELDS[skill], `exam ${SKILL_LABELS[skill]}`)}
                          </td>
                        ))}
                        <td className="border-l border-[var(--border)] px-1 py-2 text-center"><Total row={row} /></td>
                        <td className="px-1 py-2 text-center">{exportButton(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2.5 xl:hidden">
                {v2Visible.map((row) => (
                  <details key={row.studentId} className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
                    <summary className="flex cursor-pointer list-none items-center gap-3 p-3.5">
                      <span onClick={(event) => event.stopPropagation()}>{tick(row)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[var(--foreground)]">{row.name}</span>
                        <span className="block truncate text-xs text-[var(--muted)]">{[row.level, row.batch].filter(Boolean).join(" · ")}</span>
                        <StatusChip row={row} />
                      </span>
                      <Total row={row} />
                    </summary>
                    <div className="space-y-3.5 border-t border-[var(--border)] bg-[var(--surface-alt)] p-3.5 text-[var(--foreground)]">
                      {(
                        [
                          ["Test", testTotal(row.marks), SHEET_SKILLS.length * TEST_SKILL_MAX, TEST_FIELDS, TEST_SKILL_MAX],
                          ["Exam", examTotal(row.marks), SHEET_SKILLS.length * EXAM_SKILL_MAX_V2, EXAM_FIELDS, EXAM_SKILL_MAX_V2],
                        ] as const
                      ).map(([title, subtotal, outOf, fields, each]) => (
                        <div key={title}>
                          <p className="mb-1.5 flex justify-between text-xs font-bold">
                            <span>{title} /{outOf}</span>
                            <span className="tabular-nums text-[var(--muted)]">{subtotal ?? "—"}</span>
                          </p>
                          <div className="grid grid-cols-4 gap-2">
                            {SHEET_SKILLS.map((skill) => (
                              <div key={skill} className="min-w-0">
                                <span className="mb-1 block text-center text-[10px] font-bold uppercase text-[var(--muted)]">
                                  {SHORT[skill]} /{each}
                                </span>
                                {cell(row, fields[skill], `${title.toLowerCase()} ${SKILL_LABELS[skill]}`)}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div className="flex justify-end">{exportButton(row)}</div>
                    </div>
                  </details>
                ))}
              </div>
            </>
          )}

          {v1Visible.length > 0 && (
            <>
              <p className="pt-2 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                Started before the new scheme — finishing under the old marking
              </p>
              {/* The old paper sheet, on a screen wide enough to hold it. */}
              <div className="hidden overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] xl:block">
                <table className="w-full min-w-[920px] table-fixed border-collapse text-sm text-[var(--foreground)]">
                  <colgroup>
                    <col className="w-[22%]" />
                    {SHEET_SKILLS.map((s) => <col key={`a-${s}`} />)}
                    <col className="w-[7%]" />
                    {SHEET_SKILLS.map((s) => <col key={`e-${s}`} />)}
                    <col className="w-[7%]" />
                    <col className="w-[9%]" />
                  </colgroup>
                  <thead className="bg-[var(--surface-alt)] text-xs text-[var(--muted)]">
                    <tr>
                      <th rowSpan={2} className="px-3 py-2 text-left font-bold">Student</th>
                      <th colSpan={4} className="border-l border-[var(--border)] px-2 py-2 font-bold text-[var(--foreground)]">Assignment /30</th>
                      <th rowSpan={2} className="border-l border-[var(--border)] px-1 py-2 font-bold text-[var(--foreground)]">Mock test /{MOCK_TEST_MAX}</th>
                      <th colSpan={4} className="border-l border-[var(--border)] px-2 py-2 font-bold text-[var(--foreground)]">Mock exam /60</th>
                      <th rowSpan={2} className="border-l border-[var(--border)] px-1 py-2 font-bold text-[var(--foreground)]">Total /100</th>
                      <th rowSpan={2} className="px-1 py-2 font-bold">Report</th>
                    </tr>
                    <tr>
                      {SHEET_SKILLS.map((skill, i) => (
                        <th key={`a-${skill}`} className={`px-1 pb-2 font-semibold ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                          {SHORT[skill]}
                          <span className="block text-[10px] font-normal">/{ASSIGNMENT_SKILL_MAX}</span>
                        </th>
                      ))}
                      {SHEET_SKILLS.map((skill, i) => (
                        <th key={`e-${skill}`} className={`px-1 pb-2 font-semibold ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                          {SHORT[skill]}
                          <span className="block text-[10px] font-normal">/{EXAM_SKILL_MAX_V1}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {v1Visible.map((row) => (
                      <tr key={row.studentId} className="border-t border-[var(--border)]">
                        <td className="px-3 py-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            {tick(row)}
                            <div className="min-w-0">
                              <p className="truncate font-semibold" title={row.name}>{row.name}</p>
                              <p className="truncate text-xs text-[var(--muted)]">{[row.level, row.batch].filter(Boolean).join(" · ")}</p>
                              <StatusChip row={row} />
                            </div>
                          </div>
                        </td>
                        {SHEET_SKILLS.map((skill, i) => (
                          <td key={`a-${skill}`} className={`px-1 py-2 ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                            {cell(row, ASSIGNMENT_FIELDS[skill], `assignment ${SKILL_LABELS[skill]}`)}
                          </td>
                        ))}
                        <td className="border-l border-[var(--border)] px-1 py-2">{cell(row, "mockTest", "mock test")}</td>
                        {SHEET_SKILLS.map((skill, i) => (
                          <td key={`e-${skill}`} className={`px-1 py-2 ${i === 0 ? "border-l border-[var(--border)]" : ""}`}>
                            {cell(row, EXAM_FIELDS[skill], `mock exam ${SKILL_LABELS[skill]}`)}
                          </td>
                        ))}
                        <td className="border-l border-[var(--border)] px-1 py-2 text-center"><Total row={row} /></td>
                        <td className="px-1 py-2 text-center">{exportButton(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* The same sheet as one card per student, so nothing is off the side of a phone. */}
              <div className="space-y-2.5 xl:hidden">
                {v1Visible.map((row) => (
                  <details key={row.studentId} className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
                    <summary className="flex cursor-pointer list-none items-center gap-3 p-3.5">
                      <span onClick={(event) => event.stopPropagation()}>{tick(row)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[var(--foreground)]">{row.name}</span>
                        <span className="block truncate text-xs text-[var(--muted)]">{[row.level, row.batch].filter(Boolean).join(" · ")}</span>
                        <StatusChip row={row} />
                      </span>
                      <Total row={row} />
                    </summary>
                    <div className="space-y-3.5 border-t border-[var(--border)] bg-[var(--surface-alt)] p-3.5 text-[var(--foreground)]">
                      {(
                        [
                          ["Assignment", assignmentTotal(row.marks), 30, ASSIGNMENT_FIELDS, ASSIGNMENT_SKILL_MAX],
                          ["Mock exam", examTotal(row.marks), 60, EXAM_FIELDS, EXAM_SKILL_MAX_V1],
                        ] as const
                      ).map(([title, subtotal, outOf, fields, each]) => (
                        <div key={title}>
                          <p className="mb-1.5 flex justify-between text-xs font-bold">
                            <span>{title} /{outOf}</span>
                            <span className="tabular-nums text-[var(--muted)]">{subtotal ?? "—"}</span>
                          </p>
                          <div className="grid grid-cols-4 gap-2">
                            {SHEET_SKILLS.map((skill) => (
                              <div key={skill} className="min-w-0">
                                <span className="mb-1 block text-center text-[10px] font-bold uppercase text-[var(--muted)]">
                                  {SHORT[skill]} /{each}
                                </span>
                                {cell(row, fields[skill], `${title.toLowerCase()} ${SKILL_LABELS[skill]}`)}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div className="flex items-end justify-between gap-3">
                        <div className="w-24">
                          <span className="mb-1 block text-xs font-bold">Mock test /{MOCK_TEST_MAX}</span>
                          {cell(row, "mockTest", "mock test")}
                        </div>
                        {exportButton(row)}
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <p className="text-center text-xs text-[var(--muted)]">
        {canEdit ? "Marks save as you type. Half marks like 6.5 are fine. Blank means not marked yet, not zero." : "Marks are entered by tutors. From here you can export and send the result reports."}
      </p>

      {chosen.length > 0 && (
        <div className="sticky bottom-20 z-20 flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-3 shadow-2xl sm:bottom-4">
          <p className="mr-auto text-sm font-bold text-[var(--foreground)]">{chosen.length} selected</p>
          <button type="button" onClick={() => setSelected(new Set())} className={SECONDARY}>Clear</button>
          <button type="button" disabled={busy} onClick={() => exportPdf(chosen.map((row) => row.studentId))} className={SECONDARY}>
            <DownloadIcon className="h-4 w-4" /> Export PDF
          </button>
          <button type="button" disabled={busy} onClick={() => openSend(chosen.map((row) => row.studentId))} className={PRIMARY}>
            Send to students
          </button>
        </div>
      )}

      {preview && previewScores && (
        <Modal title={`Result report: ${preview.name}`} onClose={closePreview}>
          <ResultReportDocument
            report={{
              ...previewScores,
              studentName: preview.name,
              studentCode: preview.studentCode,
              level: preview.level,
              courseStart: courseStart || preview.courseStart,
              courseEnd: courseEnd || preview.courseEnd,
            }}
          />
          <DateFields start={courseStart || preview.courseStart || ""} end={courseEnd || preview.courseEnd || ""} onStart={setCourseStart} onEnd={setCourseEnd} />
          <div className="mt-4 flex flex-wrap justify-end gap-2.5">
            <button type="button" disabled={busy} onClick={() => exportPdf([preview.studentId])} className={SECONDARY}>
              <DownloadIcon className="h-4 w-4" /> Download PDF
            </button>
            <button type="button" disabled={busy} onClick={() => send([preview.studentId], true)} className={PRIMARY}>
              {busy ? "Working…" : preview.sentAt ? "Send again" : "Send to student"}
            </button>
          </div>
        </Modal>
      )}

      {sending && (
        <Modal title="Send result reports" onClose={closeSend}>
          <p className="text-sm">
            <strong>{sendCount}</strong> student{sendCount === 1 ? "" : "s"} will receive their report, with a
            notification and a popup from Becca. Their results page updates too.
          </p>
          {sendMissing.length > 0 && (
            <p className="mt-3 rounded-2xl bg-amber-100 px-4 py-3 text-sm text-amber-900">
              <strong>{sendMissing.length} skipped, marks not finished:</strong>{" "}
              {sendMissing.slice(0, 12).map((row) => row.name).join(", ")}
              {sendMissing.length > 12 ? ` and ${sendMissing.length - 12} more` : ""}
            </p>
          )}
          {sendDone.length > 0 && (
            <label className="mt-3 flex items-center gap-2.5 text-sm">
              <input type="checkbox" checked={resend} onChange={(e) => setResend(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
              Also send again to the {sendDone.length} who already have it
            </label>
          )}
          <DateFields start={courseStart} end={courseEnd} onStart={setCourseStart} onEnd={setCourseEnd} hint="Leave empty to use each student's own batch dates." />
          <div className="mt-4 flex justify-end gap-2.5">
            <button type="button" onClick={closeSend} className={SECONDARY}>Cancel</button>
            <button type="button" disabled={busy || sendCount === 0} onClick={() => send(sending, resend)} className={PRIMARY}>
              {busy ? "Sending…" : `Send ${sendCount} report${sendCount === 1 ? "" : "s"}`}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function DateFields({
  start,
  end,
  onStart,
  onEnd,
  hint,
}: {
  start: string;
  end: string;
  onStart: (value: string) => void;
  onEnd: (value: string) => void;
  hint?: string;
}) {
  return (
    <div className="mt-4">
      <p className="text-xs font-bold">Course dates on the report</p>
      <div className="mt-1.5 grid grid-cols-2 gap-2.5">
        <label className="text-xs text-[var(--muted)]">
          From
          <input type="date" value={start} onChange={(e) => onStart(e.target.value)} className={`${FIELD} mt-1 block w-full`} />
        </label>
        <label className="text-xs text-[var(--muted)]">
          To
          <input type="date" value={end} onChange={(e) => onEnd(e.target.value)} className={`${FIELD} mt-1 block w-full`} />
        </label>
      </div>
      {hint && <p className="mt-1.5 text-xs text-[var(--muted)]">{hint}</p>}
    </div>
  );
}
