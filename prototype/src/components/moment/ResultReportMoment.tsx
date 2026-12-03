"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import Mascot from "@/components/Mascot";
import { useMoment } from "@/lib/moment-queue";
import { markReportSeen, useResultReports } from "@/lib/client/result-reports";

/**
 * "Your result is ready." Becca, the first time the student is in the portal
 * after a tutor or the office sends their report. The bell and the push have
 * already rung; this makes sure it is not missed. Once per sending: viewing or
 * dismissing it is recorded on the report, so it does not return on another
 * device, and a re-sent (corrected) report announces itself again.
 *
 * The score is left for the report itself: a popup is no place to be told you
 * did not pass.
 */
export default function ResultReportMoment() {
  const pathname = usePathname() ?? "";
  const { reports } = useResultReports();
  const [done, setDone] = useState(false);
  const fresh = reports?.find((entry) => !entry.seen) ?? null;

  const due = Boolean(fresh) && !done && !pathname.startsWith("/live");
  const { open, close } = useMoment("result-report", due);

  if (!open || !fresh || done || typeof document === "undefined") return null;

  const finish = () => {
    // Every unseen report is covered by this one visit to the results.
    reports?.filter((entry) => !entry.seen).forEach((entry) => markReportSeen(entry.id));
    setDone(true);
    close();
  };

  const view = () => {
    finish();
    window.location.assign(`/results/report/${fresh.id}`);
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] grid place-items-center bg-black/50 p-5" role="dialog" aria-modal="true" aria-label="Your result is ready">
      <div className="w-full max-w-sm overflow-hidden rounded-[28px] border border-[var(--border)] bg-[var(--surface)] text-center shadow-[0_30px_80px_-20px_rgba(0,0,0,0.5)]">
        <div className="bg-[var(--accent-soft)] px-6 pt-6">
          <Mascot mood={fresh.report.passed ? "celebrating" : "presenting"} className="mx-auto h-20 w-20" />
        </div>
        <div className="p-6">
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--accent)]">Becca</p>
          <h2 className="mt-1.5 text-lg font-bold text-[var(--foreground)]">Your {fresh.report.level} result is ready</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--foreground-soft)]">
            Your school has sent your result report. Open it to see your scores and download your PDF.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <button type="button" onClick={view} className="rounded-full bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-110">
              See my result
            </button>
            <button type="button" onClick={finish} className="text-xs font-medium text-[var(--muted)]">
              Later
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
