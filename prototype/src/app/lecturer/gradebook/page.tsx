"use client";

export const dynamic = "force-dynamic";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useConfirmedSession as useSession } from "@/lib/useConfirmedSession";
import LecturerShell from "@/components/LecturerShell";
import ScoreGradebook from "@/components/gradebook/ScoreGradebook";
import ExamSittingsSection from "@/components/gradebook/ExamSittingsSection";
import { homePathForRole } from "@/lib/portal";
import { ResultsIcon } from "@/components/icons";

/**
 * The tutor's gradebook: the school's paper sheet, with Export and Send on it.
 * All of it lives in <ScoreGradebook />, which the office uses too.
 */
export default function GradebookPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const role = ((session as { user?: { role?: string } } | null)?.user?.role ?? "").toLowerCase();
  const allowed = status === "authenticated" && (role === "lecturer" || role === "admin");

  useEffect(() => {
    if (status === "unauthenticated") router.push("/auth/lecturer/signin");
    // Send them to their OWN portal, not to the student one by assumption.
    else if (status === "authenticated" && !allowed) router.push(homePathForRole(role));
  }, [status, allowed, role, router]);

  return (
    <LecturerShell>
      {/* min-w-0 so a wide table can never push the whole shell sideways. */}
      <div className="min-w-0 space-y-5 p-3 sm:p-6">
        <header className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-2xl font-bold text-[var(--foreground)] sm:text-3xl">
            <ResultsIcon className="h-6 w-6 shrink-0 text-[var(--accent)] sm:h-7 sm:w-7" />
            Gradebook
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
            Type each student’s marks in the 9 boxes: 4 for the assignment, 1 mock test, and 4 for the mock exam. The line under their name says how many boxes are still empty. When it says all marks are in, you can send the result.
          </p>
        </header>

        {allowed && (
          <>
            <ScoreGradebook api="/api/lecturer/gradebook" canEdit />
            <ExamSittingsSection />
          </>
        )}
      </div>
    </LecturerShell>
  );
}
