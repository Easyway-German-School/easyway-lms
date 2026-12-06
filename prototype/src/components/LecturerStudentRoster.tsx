"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { deliveryModeLabel, goLiveKeyFor, groupByClass } from "@/lib/lecturer-class-groups";
import { programmeLabel } from "@/lib/programme-type";
import { BroadcastIcon, SparklesIcon } from "@/components/icons";

export type LecturerStudent = {
  id: string;
  name: string;
  email: string;
  studentCode: string | null;
  level: string;
  sessionSlot: string;
  branchId?: string | null;
  /** physical | online — whether the student's branch has a video room. */
  branchMode?: string | null;
  classType: string;
  deliveryMode: string | null;
  branchName: string | null;
  status: string;
  pathway: string;
  /**
   * Put here by the office rather than found by branch + level. Worth marking:
   * a tutor scanning their own class for a name they do not recognise should
   * be able to see straight away that it was deliberate.
   */
  namedByOffice?: boolean;
  joinedAt: string;
  phone: string | null;
  city: string | null;
  country: string | null;
  batch: string | null;
  photoUrl: string | null;
  totalPaid: number;
  tuitionFee: number;
  outstanding: number;
  hasAccess: boolean;
  /** "October 2026" while placed in an intake that has not opened. */
  waitingBatch?: string | null;
  attendanceRate: number | null;
  sessionsRecorded: number;
  submissions: number;
  certificates: number;
};

/**
 * The tutor's class list, split into the classes they actually teach.
 *
 * Shared between /lecturer/students and the attendance tab so a tutor sees the
 * same names and the same details in both places — two roster views that
 * disagreed would be worse than one. A tutor who takes more than one level, or
 * the same level online and in the room, used to get all of it in one flat
 * pile; it now groups by level · delivery mode · sitting · BATCH (see
 * lib/lecturer-class-groups) with "Go live" and "Message this group" per class.
 * September and October A1 morning overlap for a month and are two classes —
 * one header each, so the tutor goes live with the one they mean.
 */

function naira(amount: number) {
  return `₦${Math.max(0, Math.round(amount)).toLocaleString()}`;
}

function Avatar({ student }: { student: LecturerStudent }) {
  if (student.photoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={student.photoUrl} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />;
  }
  return (
    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-sm font-bold text-[var(--accent)]">
      {student.name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function ModeBadge({ mode }: { mode: string | null }) {
  const normalised = (mode || "physical").toLowerCase();
  const tone =
    normalised === "online"
      ? "bg-sky-500/12 text-sky-700"
      : normalised === "hybrid"
        ? "bg-violet-500/12 text-violet-700"
        : "bg-[var(--surface-alt)] text-[var(--muted)]";
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tone}`}>
      {deliveryModeLabel(normalised)}
    </span>
  );
}

type StudentInsights = {
  archetype: { key: string; label: string; blurb: string; tone: "good" | "bad" | "warn" | "neutral" };
  summary: string;
  engagementScore: number;
  riskScore: number;
  daysSinceSeen: number | null;
  goodHoursToReach: string[];
  skills: Array<{ skill: string; mastery: number | null; attempts: number }>;
  weakestSkill: string | null;
};

const TONE_CLASSES: Record<string, string> = {
  good: "bg-emerald-500/10 text-emerald-700",
  bad: "bg-rose-500/10 text-rose-700",
  warn: "bg-amber-500/15 text-amber-800",
  neutral: "bg-[var(--accent-soft)] text-[var(--accent)]",
};

function InsightsPanel({ studentId }: { studentId: string }) {
  const [insights, setInsights] = useState<StudentInsights | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setInsights(null);
    setFailed(false);
    void fetch(`/api/lecturer/students/${studentId}/insights`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((body) => {
        if (!cancelled) setInsights(body as StudentInsights);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  if (failed) return null;
  if (!insights) {
    return <p className="mt-4 text-xs text-[var(--muted)]">Reading how this student actually studies…</p>;
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
        <SparklesIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
        How they actually study
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${TONE_CLASSES[insights.archetype.tone]}`}>
          {insights.archetype.label}
        </span>
        {insights.goodHoursToReach.length > 0 ? (
          <span className="text-xs text-[var(--muted)]">
            Best time to reach them: {insights.goodHoursToReach.join(", ")}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-sm text-[var(--foreground)]">{insights.summary}</p>

      {insights.skills.some((row) => row.attempts > 0) ? (
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
          {insights.skills
            .filter((row) => row.attempts > 0)
            .map((row) => (
              <div key={row.skill} className="flex items-center justify-between gap-2">
                <span
                  className={`text-xs capitalize ${
                    row.skill === insights.weakestSkill ? "font-semibold text-amber-700" : "text-[var(--muted)]"
                  }`}
                >
                  {row.skill}
                </span>
                <span className="text-xs font-medium text-[var(--foreground)]">{Math.round(row.mastery ?? 0)}</span>
              </div>
            ))}
        </div>
      ) : null}
    </div>
  );
}

function DetailPanel({ student }: { student: LecturerStudent }) {
  // `capitalize` is opt-in per row. Applied to the whole list it title-cased
  // email addresses into things like "Jasonoamen@Gmail.Com".
  const facts: Array<[string, string, boolean?]> = [
    ["Student code", student.studentCode || "—"],
    ["Email", student.email],
    ["Phone", student.phone || "—"],
    ["Location", [student.city, student.country].filter(Boolean).join(", ") || "—"],
    ["Branch", student.branchName || "—"],
    ["Programme", programmeLabel(student.pathway)],
    ["Level", student.level, true],
    ["Delivery", deliveryModeLabel(student.deliveryMode)],
    ["Batch", student.batch || "—"],
    ["Session", student.sessionSlot, true],
    ["Class type", student.classType, true],
    ["Pathway", student.pathway],
    ["Status", student.status === "paused" ? "Paused" : student.status],
    ["Joined", new Date(student.joinedAt).toLocaleDateString()],
    ["Attendance", student.attendanceRate === null ? "No sessions recorded yet" : `${student.attendanceRate}% of ${student.sessionsRecorded}`],
    ["Assignments handed in", String(student.submissions)],
    ["Certificates", String(student.certificates)],
  ];

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-5">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar student={student} />
        <div className="min-w-0">
          <p className="font-bold text-[var(--foreground)]">{student.name}</p>
          <p className="text-xs text-[var(--muted)]">{student.studentCode || student.email}</p>
        </div>
        <span
          className={`ml-auto rounded-full px-3 py-1 text-xs font-semibold ${
            student.waitingBatch
              ? "bg-sky-500/10 text-sky-700"
              : student.hasAccess
                ? "bg-emerald-500/10 text-emerald-700"
                : "bg-amber-500/15 text-amber-800"
          }`}
        >
          {student.waitingBatch
            ? `${student.waitingBatch} intake — not started`
            : student.hasAccess
              ? "Tuition cleared to attend"
              : `${naira(student.outstanding)} outstanding`}
        </span>
      </div>

      <dl className="mt-4 grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
        {facts.map(([label, value, capitalise]) => (
          <div key={label} className="flex justify-between gap-3 border-b border-[var(--border)]/50 pb-1.5 last:border-0">
            <dt className="text-xs uppercase tracking-wide text-[var(--muted)]">{label}</dt>
            <dd className={`break-all text-right text-sm font-medium text-[var(--foreground)] ${capitalise ? "capitalize" : ""}`}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <InsightsPanel studentId={student.id} />
    </div>
  );
}

function StudentRow({
  student,
  onSelect,
}: {
  student: LecturerStudent;
  onSelect: (id: string) => void;
}) {
  return (
    <tr className="border-t border-[var(--border)]/60">
      <td className="px-4 py-3">
        <div className="flex items-center gap-3">
          <Avatar student={student} />
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate font-medium text-[var(--foreground)]">
              {student.name}
              {student.namedByOffice ? (
                <span
                  className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]"
                  title="The office assigned this student to you individually."
                >
                  Assigned to you
                </span>
              ) : null}
            </p>
            <p className="truncate text-xs text-[var(--muted)]">{student.email}</p>
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-[var(--muted)]">{student.studentCode || "—"}</td>
      <td className="px-4 py-3 text-[var(--muted)]">{student.phone || "—"}</td>
      <td className="px-4 py-3 text-[var(--muted)]">
        {student.attendanceRate === null ? "—" : `${student.attendanceRate}%`}
      </td>
      <td className="px-4 py-3">
        {student.hasAccess ? (
          <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700">Cleared</span>
        ) : (
          <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-800">
            {naira(student.outstanding)} owing
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-right">
        <button
          onClick={() => onSelect(student.id)}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)]"
        >
          Details
        </button>
      </td>
    </tr>
  );
}

function GroupTable({
  students,
  onSelect,
}: {
  students: LecturerStudent[];
  onSelect: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-[var(--border)]">
      <table className="w-full text-left text-sm">
        <thead className="bg-[var(--surface-alt)] text-xs uppercase tracking-wide text-[var(--muted)]">
          <tr>
            <th className="px-4 py-3">Student</th>
            <th className="px-4 py-3">Code</th>
            <th className="px-4 py-3">Phone</th>
            <th className="px-4 py-3">Attendance</th>
            <th className="px-4 py-3">Tuition</th>
            <th className="px-4 py-3" />
          </tr>
        </thead>
        <tbody>
          {students.map((student) => (
            <StudentRow key={student.id} student={student} onSelect={onSelect} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function LecturerStudentRoster({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [students, setStudents] = useState<LecturerStudent[]>([]);
  const [cohortLabel, setCohortLabel] = useState<string | null>(null);
  const [assigned, setAssigned] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/lecturer/students", { cache: "no-store" });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(payload.error || "Could not load your students");
          return;
        }
        setStudents(payload.students || []);
        setCohortLabel(payload.cohortLabel ?? null);
        setAssigned(Boolean(payload.assigned));
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Could not load your students");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return students;
    return students.filter((student) =>
      [student.name, student.email, student.studentCode, student.phone]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(term)),
    );
  }, [students, query]);

  // The classes this tutor teaches, each with its own students. One group is
  // the ordinary case (a tutor with a single class) — the section header still
  // earns its place there by carrying the "Message this group" button.
  const groups = useMemo(() => groupByClass(filtered), [filtered]);

  const selected = students.find((student) => student.id === selectedId) ?? null;

  function messageGroup(label: string, ids: string[]) {
    const params = new URLSearchParams({ students: ids.join(","), label });
    router.push(`/lecturer/messages?${params.toString()}`);
  }

  if (loading) return <p className="text-sm text-[var(--muted)]">Loading your students…</p>;
  if (error) return <p className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>;

  if (!assigned) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold">You have no class assigned yet</p>
        <p className="mt-1">
          The school office sets which branch and level you take. Once they do, your students appear here
          automatically — you never add them yourself.
        </p>
        <Link href="/lecturer/classes" className="mt-3 inline-flex rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white">
          See my classes
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">Your class</p>
          <p className="font-semibold text-[var(--foreground)]">{cohortLabel}</p>
        </div>
        <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
          {students.length} student{students.length === 1 ? "" : "s"}
        </span>
        {groups.length > 1 ? (
          <span className="rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted)]">
            {groups.length} classes
          </span>
        ) : null}

        {/* The picker the attendance tab was missing. */}
        <select
          value={selectedId}
          onChange={(event) => setSelectedId(event.target.value)}
          className="ml-auto rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-2 text-sm text-[var(--foreground)]"
        >
          <option value="">Pick a student to see their details…</option>
          {students.map((student) => (
            <option key={student.id} value={student.id}>
              {student.name}
              {student.studentCode ? ` · ${student.studentCode}` : ""}
            </option>
          ))}
        </select>
      </div>

      {selected ? <DetailPanel student={selected} /> : null}

      {students.length === 0 ? (
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-6 text-sm text-[var(--muted)]">
          Nobody is in this class yet. Students appear here the moment they register for your branch, level and session
          — you do not have to add them. If somebody should be here and is not, ask the office to put them on your class
          by name; their branch or sitting probably does not match yours.
        </p>
      ) : compact ? null : (
        <>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name, email, phone or student code…"
            className="w-full max-w-md rounded-lg border border-[var(--border)] bg-[var(--background)] px-4 py-2 text-sm text-[var(--foreground)] placeholder-[var(--muted)]"
          />

          {filtered.length === 0 ? (
            <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-6 text-sm text-[var(--muted)]">
              No student matches “{query.trim()}”.
            </p>
          ) : (
            <div className="space-y-4">
              {groups.map((group) => {
                const ids = group.members.map((member) => member.id);
                // A class with no batch, sitting next to classes that have one, is
                // the students the office never placed in an intake. Going live "for
                // them" would ring the whole cohort, so it has no button of its own.
                const unplacedAlongsideBatches = !group.batch && groups.some((other) => other.batch);
                const liveKey = unplacedAlongsideBatches ? null : goLiveKeyFor(group);
                return (
                  <details key={group.key} open className="group rounded-2xl border border-[var(--border)]">
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 rounded-2xl px-4 py-3 [&::-webkit-details-marker]:hidden">
                      <span className="text-sm font-bold text-[var(--foreground)]">{group.label}</span>
                      <ModeBadge mode={group.mode} />
                      <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-xs font-semibold text-[var(--muted)]">
                        {group.members.length} student{group.members.length === 1 ? "" : "s"}
                      </span>
                      {unplacedAlongsideBatches ? (
                        <span
                          className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-800"
                          title="These students have no intake month on record. They can still join any of your live classes. Ask the office to place them."
                        >
                          No batch on record
                        </span>
                      ) : null}
                      <span className="ml-auto flex flex-wrap items-center gap-2">
                        {liveKey ? (
                          <Link
                            href={`/live?group=${encodeURIComponent(liveKey)}`}
                            onClick={(event) => event.stopPropagation()}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#0D7C7E] px-3.5 py-1.5 text-xs font-bold text-white transition hover:brightness-110"
                          >
                            <BroadcastIcon className="h-3.5 w-3.5" />
                            Go live{group.batch ? ` · ${group.batch}` : ""}
                          </Link>
                        ) : null}
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            messageGroup(group.label, ids);
                          }}
                          className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-white transition hover:brightness-110"
                        >
                          Message this group
                        </button>
                      </span>
                    </summary>
                    <div className="border-t border-[var(--border)] p-3">
                      <GroupTable students={group.members} onSelect={setSelectedId} />
                    </div>
                  </details>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
