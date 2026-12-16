"use client";

import Link from "next/link";
import { DownloadIcon } from "@/components/icons";
import { useResultReports } from "@/lib/client/result-reports";
import { verdictFor } from "@/lib/score-sheet";

/**
 * The result reports the school has sent this student, with their PDFs. Shown
 * on the results page and beside the certificates; renders nothing until there
 * is at least one.
 */
export default function MyResultReports({ className = "" }: { className?: string }) {
  const { reports } = useResultReports();
  if (!reports?.length) return null;

  return (
    <section className={className} aria-label="Your result reports">
      <h2 className="text-base font-semibold text-[var(--foreground)] sm:text-lg">Your result reports</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {reports.map(({ id, report, sentAt }) => (
          <div key={id} className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm font-bold text-[var(--foreground)]">{report.level} result</p>
            <p className="mt-1 text-2xl font-black tabular-nums text-[var(--foreground)]">
              {report.raw ? report.raw.total : report.total}
              <span className="text-sm font-semibold text-[var(--muted)]"> / {report.raw ? report.raw.maxTotal : 100}</span>
            </p>
            <p className="text-xs text-[var(--muted)]">
              {verdictFor(report.passed)} · sent{" "}
              {new Date(sentAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/results/report/${id}`} className="rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white">
                View report
              </Link>
              <a
                href={`/api/student/result-reports/${id}/pdf`}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--foreground)]"
              >
                <DownloadIcon className="h-3.5 w-3.5" /> Download PDF
              </a>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
