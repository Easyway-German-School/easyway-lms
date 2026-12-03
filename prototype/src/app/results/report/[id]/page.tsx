"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect } from "react";
import ResultReportDocument from "@/components/ResultReportDocument";
import { ArrowLeftIcon, DownloadIcon } from "@/components/icons";
import { markReportSeen, useResultReports } from "@/lib/client/result-reports";

/**
 * One result report, full size, with its PDF.
 *
 * Outside StudentShell like the certificate page: this is a document. It reads
 * the list endpoint, which only ever returns the signed-in student's own sent
 * reports, so guessing an id gets nothing.
 */
export default function ResultReportPage() {
  const id = useParams<{ id: string }>()?.id;
  const { reports, failed } = useResultReports();
  const found = reports?.find((entry) => entry.id === id) ?? null;

  useEffect(() => {
    if (found && !found.seen) markReportSeen(found.id);
  }, [found]);

  if (!reports) {
    return <main className="app-canvas grid min-h-screen place-items-center text-[var(--muted)]">Opening your result…</main>;
  }

  if (!found) {
    return (
      <main className="app-canvas grid min-h-screen place-items-center px-6 text-center text-[var(--muted)]">
        <div>
          <p className="text-xl font-semibold text-[var(--foreground)]">
            {failed ? "We could not load your result" : "Result report not found"}
          </p>
          <p className="mt-2 text-sm">Open your results page and try again.</p>
          <Link href="/results" className="mt-6 inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm text-[var(--foreground)]">
            Back to results
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="app-canvas min-h-screen px-4 py-6 sm:py-10">
      <div className="mx-auto mb-5 flex max-w-[640px] flex-wrap items-center justify-between gap-3">
        <Link href="/results" className="inline-flex items-center gap-2 text-sm text-[var(--muted)] underline underline-offset-4">
          <ArrowLeftIcon /> My results
        </Link>
        <a
          href={`/api/student/result-reports/${found.id}/pdf`}
          className="inline-flex items-center gap-2 rounded-full btn-glow px-6 py-3 text-sm font-bold text-white shadow-lg"
        >
          <DownloadIcon className="h-4 w-4" /> Download PDF
        </a>
      </div>
      <ResultReportDocument report={found.report} />
    </main>
  );
}
