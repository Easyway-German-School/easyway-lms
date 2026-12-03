"use client";

import { useEffect, useState } from "react";
import type { ResultReportData } from "@/lib/score-sheet";

export type SentReport = { id: string; sentAt: string; seen: boolean; report: ResultReportData };

/** The signed-in student's sent result reports. `null` while loading. */
export function useResultReports(): { reports: SentReport[] | null; failed: boolean } {
  const [reports, setReports] = useState<SentReport[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/student/result-reports", { cache: "no-store", credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error("failed");
        const data = await res.json();
        if (!cancelled) setReports(data.reports ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        setReports([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { reports, failed };
}

export function markReportSeen(id: string): void {
  fetch("/api/student/result-reports", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ id }),
    // The student is usually navigating away as this fires.
    keepalive: true,
  }).catch(() => {});
}
