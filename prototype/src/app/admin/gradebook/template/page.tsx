"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useState } from "react";
import AdminShell from "@/components/AdminShell";
import { ResultsIcon } from "@/components/icons";
import { DEFAULT_RESULT_REPORT_TEMPLATE, type ResultReportTemplate } from "@/lib/result-report-template";

/**
 * The result report's own "Design and wording" screen — the same idea as
 * /admin/certificates' editor, cut down to what the result PDF actually
 * prints: the section heading, the two score-column labels, the total row,
 * the pass/fail wording, the accent colour and whether the office stamp shows.
 *
 * The preview below is a plain mock-up, not the real PDF component — the
 * result report is drawn with pdf-lib (src/lib/result-report-pdf.ts), which
 * has no React counterpart to reuse the way the certificate editor reuses
 * <CertificateDocument />. Good enough to see the wording and colour land.
 */

function Field({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--muted)]">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
      />
      {hint && <span className="mt-1 block text-[11px] text-[var(--muted)]">{hint}</span>}
    </label>
  );
}

export default function ResultReportTemplatePage() {
  const [template, setTemplate] = useState<ResultReportTemplate>(DEFAULT_RESULT_REPORT_TEMPLATE);
  const [customised, setCustomised] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = useCallback(
    <K extends keyof ResultReportTemplate>(key: K, value: ResultReportTemplate[K]) => {
      setTemplate((current) => ({ ...current, [key]: value }));
      setMessage(null);
    },
    [],
  );

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/admin/results/template", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setTemplate(data.template);
          setCustomised(Boolean(data.customised));
        }
      } catch {
        setError("Could not load the result report settings");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/results/template", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template }),
      });
      if (!res.ok) throw new Error("Could not save the template");
      const data = await res.json();
      setTemplate(data.template);
      setCustomised(true);
      setMessage("Saved. Every result report sent from now on uses this wording.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the template");
    } finally {
      setSaving(false);
    }
  }

  async function resetTemplate() {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/results/template", { method: "DELETE" });
      if (res.ok) {
        const data = await res.json();
        setTemplate(data.template);
        setCustomised(false);
        setMessage("Reset to the built-in wording.");
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <AdminShell>
        <div className="p-6 text-sm text-[var(--muted)]">Loading…</div>
      </AdminShell>
    );
  }

  return (
    <AdminShell>
      <div className="min-w-0 space-y-5 p-4 sm:p-6">
        <header>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold text-[var(--foreground)] sm:text-3xl">
            <ResultsIcon className="h-6 w-6 shrink-0 text-[var(--accent)]" />
            Result report — design &amp; wording
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            What every result report says, for tutors and admin alike — one wording for the whole school. Back
            to the{" "}
            <a className="underline" href="/admin/gradebook">
              gradebook
            </a>
            .
          </p>
        </header>

        {error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
            {error}
          </p>
        )}
        {message && (
          <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
            {message}
          </p>
        )}

        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="text-sm font-bold uppercase tracking-[0.18em]">Design and wording</h2>

            <Field label="Section heading" value={template.sectionTitle} onChange={(v) => set("sectionTitle", v)} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Score column"
                value={template.scoreColumnLabel}
                onChange={(v) => set("scoreColumnLabel", v)}
              />
              <Field label="Max-score column" value={template.maxColumnLabel} onChange={(v) => set("maxColumnLabel", v)} />
            </div>
            <Field label="Total row label" value={template.totalRowLabel} onChange={(v) => set("totalRowLabel", v)} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Pass wording" value={template.passLabel} onChange={(v) => set("passLabel", v)} />
              <Field label="Fail wording" value={template.failLabel} onChange={(v) => set("failLabel", v)} />
            </div>
            <Field
              label="Footer note (optional)"
              value={template.footerNote}
              onChange={(v) => set("footerNote", v)}
              hint="Printed under the verdict. Leave blank to show nothing."
            />
            <label className="block">
              <span className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--muted)]">Accent colour</span>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="color"
                  value={/^#[0-9a-f]{6}$/i.test(template.accentColor) ? template.accentColor : "#D81E22"}
                  onChange={(event) => set("accentColor", event.target.value)}
                  className="h-10 w-14 cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--background)]"
                />
                <input
                  value={template.accentColor}
                  onChange={(event) => set("accentColor", event.target.value)}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </div>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2">
              <input
                type="checkbox"
                checked={template.showStamp}
                onChange={(event) => set("showStamp", event.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span className="text-sm font-semibold">Show the office stamp over a passing verdict</span>
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving}
                className="rounded-full bg-[var(--accent)] px-6 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save"}
              </button>
              {customised && (
                <button
                  type="button"
                  onClick={() => void resetTemplate()}
                  disabled={saving}
                  className="rounded-full border border-[var(--border)] px-6 py-2.5 text-sm font-bold disabled:opacity-50"
                >
                  Reset to built-in wording
                </button>
              )}
              {customised && <span className="text-xs text-[var(--muted)]">Customised by this school.</span>}
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-bold uppercase tracking-[0.18em] text-[var(--muted)]">Preview</h2>
            <div className="rounded-3xl border border-[var(--border)] bg-white p-8 text-[#111]">
              <p className="text-lg font-semibold">A1</p>
              <p className="mt-6 text-base">Elabor Anita Edose</p>
              <p className="mt-6 text-base font-bold" style={{ color: template.accentColor }}>
                {template.sectionTitle || "Ergebnisse"}
              </p>
              <div className="mt-2 border border-[#111] text-sm">
                <div className="grid grid-cols-3 border-b border-[#111]">
                  <div className="border-r border-[#111] px-2 py-1" />
                  <div className="border-r border-[#111] px-2 py-1">{template.scoreColumnLabel}</div>
                  <div className="px-2 py-1">{template.maxColumnLabel}</div>
                </div>
                {[
                  ["Lesen", 18],
                  ["Hören", 17],
                  ["Schreiben", 19],
                  ["Sprechen", 20],
                ].map(([skill, score]) => (
                  <div key={skill as string} className="grid grid-cols-3 border-b border-[#111]">
                    <div className="border-r border-[#111] px-2 py-1">{skill}</div>
                    <div className="border-r border-[#111] px-2 py-1">{score}</div>
                    <div className="px-2 py-1">25</div>
                  </div>
                ))}
                <div className="grid grid-cols-3 font-bold">
                  <div className="border-r border-[#111] px-2 py-1">{template.totalRowLabel}</div>
                  <div className="border-r border-[#111] px-2 py-1">74</div>
                  <div className="px-2 py-1">100</div>
                </div>
              </div>
              <p className="mt-6 text-base font-bold" style={{ color: template.accentColor }}>
                = {template.passLabel || "Bestanden"}
                {template.showStamp && (
                  <span className="ml-3 inline-block rounded-full border-2 border-dashed border-[var(--muted)] px-3 py-1 align-middle text-[10px] font-semibold text-[var(--muted)]">
                    stamp
                  </span>
                )}
              </p>
              {template.footerNote && <p className="mt-4 text-xs text-[var(--muted)]">{template.footerNote}</p>}
            </div>
            <p className="text-xs text-[var(--muted)]">
              A mock-up, not the exact PDF — the real document also carries the school&apos;s letterhead,
              contact details and the stamp image itself when it applies.
            </p>
          </div>
        </div>
      </div>
    </AdminShell>
  );
}
