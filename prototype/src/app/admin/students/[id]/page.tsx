"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { motion } from "framer-motion";

import AdminShell from "@/components/AdminShell";
import {
  AlertIcon,
  AttendanceIcon,
  CameraIcon,
  CertificateIcon,
  CheckCircleIcon,
  ClockIcon,
  CrossCircleIcon,
  EyeIcon,
  LockIcon,
  MailIcon,
  MapIcon,
  PencilIcon,
  PulseIcon,
  ResultsIcon,
  ShieldIcon,
  SparklesIcon,
  UnlockIcon,
  WalletIcon,
} from "@/components/icons";
import { SEGMENT_LABELS, STUDENT_STATUSES } from "@/lib/student-segments";
import { programmeLabel } from "@/lib/programme-type";
import { packageOptions } from "@/app/auth/signup/options";
import { isTravelPackagePathway } from "@/lib/payment";
import { TIME_SLOTS, SLOT_DEFAULTS } from "@/lib/class-times";
import { defaultSessionSettings, isCellEnabled, isModeEnabled, type SessionSettings } from "@/lib/school-settings";
import { isOnlineBranch } from "@/lib/online-branch";
import { MONTH_NAMES, monthNameToIndex, nearestBatchYear, resolveBatchWindow, yearFromBatchLabel } from "@/lib/batch";
import { coversClassType, type LecturerAssignment } from "@/lib/lecturer-assignment";
import { HYBRID_SESSION_SLOTS } from "@/lib/hybrid-combo";
import { SET_CAPACITIES } from "@/lib/batch-splitting";
import SchedulePreview from "@/components/admin/SchedulePreview";
import LevelHistoryManager from "@/components/admin/LevelHistoryManager";

/**
 * One student's file.
 *
 * WHAT THIS REPLACES. A row in a table, and a modal that printed the raw
 * admission JSON with the keys prettified. Everything else the school knew
 * about a person — whether they had paid, whether they were turning up,
 * whether they were passing, whether our email to them had bounced — lived on
 * a different screen or on no screen at all.
 *
 * IT REFRESHES ITSELF. A file that goes stale the moment it is opened is a
 * screenshot. This re-reads every 20 seconds and says plainly, in the header,
 * when it last did — so an admin on the phone to a student who is paying right
 * now watches the padlock open rather than wondering whether to hit reload.
 * Paused when the tab is hidden: a file left open on a second monitor
 * overnight should not be four thousand queries by morning.
 *
 * WHAT IT DELIBERATELY DOES NOT SHOW. The uploaded ID documents. The dossier
 * surfaces the fact that an ID was provided and its file name, because "did
 * this person supply ID" is an admissions question; the scan itself is not
 * something the front desk needs on screen to answer a phone call, and putting
 * it one click from the roster is how a passport ends up on a shared monitor.
 * The passport photo IS shown — recognising the person is the point of a file.
 */

type Dossier = {
  generatedAt: string;
  viewer: { adminRole: string; canSeeMoney: boolean; canRecordPayment: boolean; sharedStudentsEnabled: boolean };
  identity: {
    id: string;
    studentCode: string | null;
    name: string;
    email: string | null;
    phone: string | null;
    photoUrl: string | null;
    studentType: "new" | "returning" | null;
    status: string;
    level: string;
    sessionSlot: string;
    classType: string;
    deliveryMode: string;
    signupSet: string | null;
    pathway: string;
    outcome: string;
    examReadiness: number;
    branch: { id: string; name: string; mode: string; location: string | null } | null;
    tutor: { id: string; name: string; email: string | null; status: string } | null;
    coTutors: Array<{ id: string; name: string; email: string | null; role: string | null }>;
    hybridOnlineSlot: string | null;
    registeredAt: string;
    updatedAt: string;
    daysEnrolled: number;
    graduationDate: string | null;
  };
  account: {
    userId: string | null;
    twoFactorOn: boolean;
    passwordClaimed: boolean;
    accountCreatedAt: string | null;
    welcomeTourSeenAt: string | null;
    lastJourneySeenAt: string | null;
    loginIsTemporary: boolean;
    loginUpgradedByStudentAt: string | null;
    loginUpgradedFrom: string | null;
  };
  origin: { source: string; status: string; enquiredAt: string; notes: string | null } | null;
  money: {
    paywall: "unpaid" | "registeredOnly" | "owesThisLevel" | "depositPaid" | "fullPaid";
    lockedOut: boolean;
    /** Already sat a previous level — registration is not on this file. */
    returningStudent?: boolean;
    /** Placed in an intake that has not opened — the portal is a countdown. */
    waitingForBatch?: boolean;
    batchLabel?: string | null;
    batchStartsOn?: string | null;
    daysUntilBatchStart?: number;
    partPayer: boolean;
    balanceLockAt: string | null;
    balanceLockActive: boolean;
    graceUntil: string | null;
    fee?: number;
    deposit?: number;
    paid?: number;
    owed?: number;
    /** This level is clear, but an older un-flagged charge is still what keeps the portal locked. */
    owesPriorLevel?: boolean;
    priorLevelOutstanding?: number;
    feeProgressPercent?: number;
    reminderStages?: Record<string, boolean>;
    payments?: Array<{
      id: string;
      amount: number;
      currency: string;
      status: string;
      method: string;
      description: string | null;
      createdAt: string;
    }>;
    charges?: Array<{
      id: string;
      level: string;
      amount: number;
      waivedAmount: number;
      historyStatus: string;
    }>;
  };
  attendance: {
    total: number;
    attended: number;
    rate: number | null;
    last30: { total: number; attended: number; rate: number | null };
    recent: Array<{ id: string; date: string; status: string; present: boolean; notes: string | null }>;
  };
  academics: {
    averageScore: number | null;
    grades: Array<{ id: string; type: string; score: number; grade: string | null; createdAt: string }>;
    submissions: Array<{ id: string; title: string; score: number | null; createdAt: string }>;
    examRegistrations: Array<{ id: string; status: string; createdAt: string }>;
    certificates: Array<{
      id: string;
      kind: string;
      level: string;
      award: string;
      serial: string;
      passed: boolean;
      createdAt: string;
    }>;
  };
  journey: {
    classesStartedAt: string | null;
    startConfirmedAt: string | null;
    startConfirmedVia: string | null;
    notStartedCount: number;
    notStartedReason: string | null;
    levelCompletedAt: string | null;
    levelCompletedFor: string | null;
    heldBackAt: string | null;
    heldBackReason: string | null;
    germanyGoal: string | null;
    germanyGoalNote: string | null;
    events: Array<{
      id: string;
      type: string;
      stage: string | null;
      label: string;
      detail: string | null;
      source: string;
      occurredAt: string;
    }>;
  };
  engagement: {
    videos: Array<{ id: string; title: string; completed: boolean; positionSeconds: number; updatedAt: string }>;
    notifications: Array<{ id: string; title: string; message: string; createdAt: string; dedupeKey: string | null }>;
  };
  email: {
    queued: number;
    log: Array<{
      id: string;
      type: string;
      subject: string;
      status: string;
      errorMessage: string | null;
      createdAt: string;
    }>;
  };
  admissionEntries: Array<{ key: string; value: string }>;
  // The structured record — see lib/student-profile.ts. Null only for a
  // pre-migration account before the backfill script has run.
  profile: {
    phone: string | null;
    altPhone: string | null;
    whatsapp: string | null;
    addressLine: string | null;
    city: string | null;
    stateRegion: string | null;
    country: string | null;
    postalCode: string | null;
    dateOfBirth: string | null;
    gender: string | null;
    nationality: string | null;
    govIdType: string | null;
    govIdNumber: string | null;
    emergencyName: string | null;
    emergencyPhone: string | null;
    emergencyRelation: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    occupation: string | null;
    employer: string | null;
    priorEducation: string | null;
    heardFrom: string | null;
    visaStatus: string | null;
  } | null;
  tags: string[];
  segments: string[];
  // The per-level history — see lib/student-enrolment.ts. Newest first.
  enrolments: Array<{
    id: string;
    level: string;
    sessionSlot: string;
    classType: string;
    deliveryMode: string;
    batchMonth: string | null;
    batchYear: number | null;
    startedAt: string | null;
    endedAt: string | null;
    outcome: string;
    outcomeNote: string | null;
    feeSnapshot: number | null;
    branchName: string | null;
    tutorName: string | null;
    createdAt: string;
  }>;
};

const PAYWALL_LABEL: Record<Dossier["money"]["paywall"], string> = {
  unpaid: "Nothing paid",
  registeredOnly: "Registered only — below deposit",
  owesThisLevel: "This level unpaid",
  depositPaid: "Deposit paid",
  fullPaid: "Paid in full",
};

const ADMISSION_LABELS: Record<string, string> = {
  dob: "Date of birth",
  bloodGroup: "Blood group",
  motherTongue: "Mother tongue",
  birthPlace: "Place of birth",
  idNumber: "ID number",
  idProofFileName: "ID document",
  photoFileName: "Photo file",
  parentIdProofFileName: "Parent ID document",
  prevSchoolName: "Previous school",
  prevSchoolAddress: "Previous school address",
  prevSchoolClass: "Previous class",
  prevPassoutYear: "Year left",
  studentType: "Student type",
  classApplied: "Class applied for",
  fatherName: "Father",
  fatherPhone: "Father's phone",
  fatherOccupation: "Father's occupation",
  motherName: "Mother",
  motherPhone: "Mother's phone",
  motherOccupation: "Mother's occupation",
  emergencyContactName: "Emergency contact",
  emergencyContactInfo: "Emergency number",
  allowParentLogin: "Parent login allowed",
  transportRoute: "Transport route",
  heardFrom: "Heard about us via",
};

/** Two years back to two ahead, plus whatever is saved now — so a wrong year can always be put right. */
function batchYearChoices(current: number) {
  const thisYear = new Date().getFullYear();
  const years = new Set<number>();
  for (let year = thisYear - 2; year <= thisYear + 2; year += 1) years.add(year);
  if (Number.isInteger(current) && current >= 1900 && current <= 2200) years.add(current);
  return [...years].sort((a, b) => a - b);
}

function labelFor(key: string) {
  return (
    ADMISSION_LABELS[key] ??
    key
      .replace(/([A-Z])/g, " $1")
      .replace(/_/g, " ")
      .replace(/^./, (character) => character.toUpperCase())
  );
}

function naira(value: number) {
  return `₦${value.toLocaleString("en-NG")}`;
}

function when(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface-soft)] p-6 shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-bold uppercase tracking-[0.18em] text-[var(--foreground)]">{title}</h2>
        {hint && <p className="text-xs text-[var(--muted)]">{hint}</p>}
      </div>
      <div className="mt-5">{children}</div>
    </div>
  );
}

/**
 * The one field on this file that is also a control.
 *
 * Everything else here is a read-out, and deliberately so — a file people ring
 * students from should not be a form you can fat-finger. The tutor is the
 * exception because it is the field most often WRONG at exactly this moment:
 * somebody has the student's file open precisely because that student says
 * they cannot see their class, and the answer is nearly always that nobody was
 * ever put in front of them. Making that a trip to another screen is what kept
 * it unfixed.
 */
function TutorField({
  studentId,
  current,
  onChanged,
}: {
  studentId: string;
  current: { id: string; name: string; status: string } | null;
  onChanged: () => void;
}) {
  const [tutors, setTutors] = useState<Array<{ id: string; name: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [loadingTutors, setLoadingTutors] = useState(true);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/admin/students/tutor-options", { cache: "no-store" });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Could not load tutors.");
        if (cancelled) return;
        setTutors(
          (payload.lecturers || []).map((tutor: { id: string; user: { name: string | null; email: string } }) => ({
            id: tutor.id,
            name: tutor.user.name || tutor.user.email,
          })),
        );
      } catch (error) {
        if (!cancelled) setProblem(error instanceof Error ? error.message : "Could not load tutors.");
      } finally {
        if (!cancelled) setLoadingTutors(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function change(lecturerId: string) {
    setSaving(true);
    setProblem("");
    try {
      const response = await fetch("/api/admin/students", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId, tutorId: lecturerId || null }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Could not change this student's tutor");
      }
      onChanged();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not change this student's tutor");
    } finally {
      setSaving(false);
    }
  }

  /**
   * The current tutor is always an option, even before the list has arrived.
   *
   * Without this the select spends its first second holding a value none of
   * its options match, which a browser renders as the first option — so a
   * student who HAS a tutor flashes "Not assigned" in amber at somebody who is
   * very likely reading this field to find out exactly that.
   */
  const options = current
    ? [{ id: current.id, name: current.name }, ...tutors.filter((tutor) => tutor.id !== current.id)]
    : tutors;

  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Tutor</p>
      <select
        aria-label="Tutor"
        value={current?.id ?? ""}
        disabled={saving || loadingTutors}
        onChange={(event) => change(event.target.value)}
        className={`mt-1 w-full rounded-lg border px-2 py-1.5 text-sm font-semibold ${
          current
            ? "border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]"
            : "border-amber-300 bg-amber-50 text-amber-800"
        }`}
      >
        <option value="">Not assigned</option>
        {options.map((tutor) => (
          <option key={tutor.id} value={tutor.id}>
            {tutor.name}
          </option>
        ))}
      </select>
      {current && current.status && current.status !== "active" ? (
        <p className="mt-1 text-[11px] font-semibold text-amber-700">
          This tutor is {current.status.replace("_", " ")}.
        </p>
      ) : null}
      {problem ? <p className="mt-1 text-[11px] font-semibold text-red-600">{problem}</p> : null}
    </div>
  );
}

/**
 * Which set (A, B, ...) of a SPLIT cohort this student sits in — see
 * lib/batch-splitting.ts. Purely an office/tutor distinction (the student
 * never sees it); hand-editable here for a mid-term move between sets, or to
 * set one by hand for a student who signed up before the cohort was split.
 * Saves immediately, same pattern as TutorField above.
 */
function SignupSetField({
  studentId,
  current,
  onChanged,
}: {
  studentId: string;
  current: string | null;
  onChanged: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");

  async function change(set: string) {
    setSaving(true);
    setProblem("");
    try {
      const response = await fetch("/api/admin/students", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId, signupSet: set || null }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Could not change this student's set");
      }
      onChanged();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not change this student's set");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Set (split cohort)</p>
      <select
        aria-label="Set"
        value={current ?? ""}
        disabled={saving}
        onChange={(event) => change(event.target.value)}
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-sm font-semibold text-[var(--foreground)]"
      >
        <option value="">Not split</option>
        {SET_CAPACITIES.map((tier) => (
          <option key={tier.set} value={tier.set}>
            Set {tier.set}
          </option>
        ))}
      </select>
      {problem ? <p className="mt-1 text-[11px] font-semibold text-red-600">{problem}</p> : null}
    </div>
  );
}

/**
 * Extra tutors beyond the primary one — same rule as the roster page's Add/Edit
 * form (see lib/tenant/features.ts): only when this school has turned sharing
 * on, and only for an online/hybrid student. Saves immediately, like TutorField
 * above, rather than waiting for the bigger "Edit details" modal.
 */
/** Does this tutor's coverage plausibly reach this student's online sitting? A hint for sorting, not the authoritative match. */
function suggestsOnlineTutor(
  assignment: LecturerAssignment | undefined,
  level: string | undefined,
  onlineSlot: string | null | undefined,
): boolean {
  if (!assignment || !level || !onlineSlot) return false;
  if (!coversClassType(assignment, "online")) return false;
  const levelOk = !assignment.levels.length || assignment.levels.some((l) => l.toUpperCase() === level.toUpperCase());
  const slotOk =
    !assignment.sessionSlots.length || assignment.sessionSlots.some((s) => s.toLowerCase() === onlineSlot.toLowerCase());
  return levelOk && slotOk;
}

function CoTutorsField({
  studentId,
  primaryTutorId,
  current,
  level,
  onlineSlot,
  sharingEnabled,
  onChanged,
}: {
  studentId: string;
  primaryTutorId: string | null;
  current: Array<{ id: string; name: string }>;
  /** The student's level — narrows which tutors get the "Suggested" badge. */
  level?: string;
  /** Their online sitting (the whole slot for an online-only student, the online half of a hybrid combo) — same purpose. */
  onlineSlot?: string | null;
  /**
   * Whether this school has "more than one tutor per student" turned on
   * (roster.sharedStudents, set at /platform). When it is off the API still
   * lets ONE extra tutor through by hand — a rescue valve for a hybrid
   * student the auto-assign fail-safe half-matched (see
   * lib/tutor-auto-assign.ts) — but refuses a second, so the picker caps
   * itself here to match rather than let the office fill a list the server
   * will reject past the first entry.
   */
  sharingEnabled: boolean;
  onChanged: () => void;
}) {
  const [tutors, setTutors] = useState<Array<{ id: string; name: string; suggested: boolean }>>([]);
  const [saving, setSaving] = useState(false);
  const [loadingTutors, setLoadingTutors] = useState(true);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/admin/students/tutor-options", { cache: "no-store" });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Could not load tutors.");
        if (cancelled) return;
        setTutors(
          (payload.lecturers || []).map(
            (tutor: { id: string; user: { name: string | null; email: string }; assignment: LecturerAssignment }) => ({
              id: tutor.id,
              name: tutor.user.name || tutor.user.email,
              // A rough same-signal-as-the-real-engine hint, not an
              // authoritative match (that lives server-side in
              // tutor-auto-assign.ts and runs at signup) — this just orders the
              // picker so the office is not scanning the whole tutor directory
              // by hand to find who actually covers this student's online sitting.
              suggested: suggestsOnlineTutor(tutor.assignment, level, onlineSlot),
            }),
          ),
        );
      } catch (error) {
        if (!cancelled) setProblem(error instanceof Error ? error.message : "Could not load tutors.");
      } finally {
        if (!cancelled) setLoadingTutors(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [level, onlineSlot]);

  async function toggle(lecturerId: string, checked: boolean) {
    const next = checked
      ? [...current.map((c) => c.id), lecturerId]
      : current.map((c) => c.id).filter((id) => id !== lecturerId);
    setSaving(true);
    setProblem("");
    try {
      const response = await fetch("/api/admin/students", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId, coTutorIds: next }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Could not change this student's extra tutors");
      }
      onChanged();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not change this student's extra tutors");
    } finally {
      setSaving(false);
    }
  }

  const currentIds = new Set(current.map((c) => c.id));
  const atRescueCap = !sharingEnabled && currentIds.size >= 1;
  const options = tutors
    .filter((tutor) => tutor.id !== primaryTutorId)
    // Suggested tutors first, so the office picks from the top of the list
    // instead of hunting through everyone who teaches anywhere.
    .sort((a, b) => Number(b.suggested) - Number(a.suggested));

  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">
        Additional tutors {onlineSlot ? <span className="font-normal normal-case">— suggested by online sitting</span> : null}
      </p>
      <div className="mt-1 max-h-32 space-y-1 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--background)] p-2">
        {options.length === 0 ? (
          <p className="px-1 py-1 text-xs text-[var(--muted)]">No other tutors to add.</p>
        ) : (
          options.map((tutor) => {
            const checked = currentIds.has(tutor.id);
            return (
              <label key={tutor.id} className="flex items-center gap-2 rounded px-1 py-0.5 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={saving || loadingTutors || (atRescueCap && !checked)}
                  onChange={(event) => void toggle(tutor.id, event.target.checked)}
                />
                <span>{tutor.name}</span>
                {tutor.suggested ? (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                    Suggested
                  </span>
                ) : null}
              </label>
            );
          })
        )}
      </div>
      {!sharingEnabled ? (
        <p className="mt-1 text-[11px] leading-4 text-[var(--muted)]">
          Multi-tutor mode is off for this school, so only one extra tutor can be added by hand here — enough to
          cover a hybrid student&apos;s online half. Turn on &quot;Online / hybrid students can have more than one
          tutor&quot; in /platform for full sharing.
        </p>
      ) : null}
      {problem ? <p className="mt-1 text-[11px] font-semibold text-red-600">{problem}</p> : null}
    </div>
  );
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-[var(--foreground)]">{value || "—"}</p>
    </div>
  );
}

/** A number with its own headline. Used for the four vitals under the header. */
function Vital({
  icon,
  label,
  value,
  sub,
  tone = "neutral",
}: {
  icon: ReactNode;
  label: string;
  value: string;
  sub?: string;
  tone?: "neutral" | "good" | "warn" | "bad";
}) {
  const toneClass = {
    neutral: "text-[var(--foreground)]",
    good: "text-emerald-600",
    warn: "text-amber-600",
    bad: "text-red-600",
  }[tone];

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-soft)] p-4">
      <div className="flex items-center gap-2 text-[var(--muted)]">
        <span className="text-[var(--accent)]">{icon}</span>
        <p className="text-[10px] font-bold uppercase tracking-[0.16em]">{label}</p>
      </div>
      <p className={`mt-2 text-2xl font-black tracking-tight ${toneClass}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-[var(--muted)]">{sub}</p>}
    </div>
  );
}

export default function StudentDossierPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id;
  const [tagDraft, setTagDraft] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);

  const [data, setData] = useState<Dossier | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [photoBroken, setPhotoBroken] = useState(false);
  const [issuingCode, setIssuingCode] = useState(false);
  const [issueCodeError, setIssueCodeError] = useState<string | null>(null);
  const [unissuingCode, setUnissuingCode] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetResult, setResetResult] = useState<{ password: string; email: string; emailed: boolean } | null>(null);

  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  // An on-page form, not window.prompt() — a prompt() silently returns null (no
  // dialog, no error) inside an embedded/sandboxed browser frame, which made
  // this button look broken with zero feedback. A real form always shows.
  const [holdReasonOpen, setHoldReasonOpen] = useState(false);
  const [holdReasonDraft, setHoldReasonDraft] = useState("");

  // Tuition balance & reminders panel — grace date + "send reminder now".
  const [graceInput, setGraceInput] = useState("");
  const [balanceBusy, setBalanceBusy] = useState<"grace" | "reminder" | null>(null);
  const [balanceMsg, setBalanceMsg] = useState<string | null>(null);

  // "Record a payment this student made" — cash / transfer taken at the desk or
  // over the phone. Open to a viewer with `payments` (the fee book) OR
  // `enrolment` (Customer Care, who sees no amounts but can still clear a
  // student's way into class). The server replies with that one student's
  // unlock status, which is all this panel shows.
  const [payOpen, setPayOpen] = useState(false);
  const [payForm, setPayForm] = useState({
    amount: "",
    method: "bank_transfer",
    kind: "tuition" as "tuition" | "registration",
    note: "",
  });
  const [payBusy, setPayBusy] = useState(false);
  const [payMsg, setPayMsg] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const [fixOpen, setFixOpen] = useState(false);
  const [fixForm, setFixForm] = useState({ level: "", amount: "", reason: "" });
  const [fixBusy, setFixBusy] = useState(false);
  const [fixMsg, setFixMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const paymentAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  /**
   * Editing is deliberately behind its own modal rather than inline fields —
   * this file is read from during a live phone call, and a value that changes
   * the moment someone glances at it is how a fat-finger becomes a wrong
   * timetable. Opening "Edit details" is a decision; reading the page is not.
   */
  const [editOpen, setEditOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [branches, setBranches] = useState<Array<{ id: string; name: string; mode?: string | null }>>([]);
  const [sessionCfg, setSessionCfg] = useState<SessionSettings>(() => defaultSessionSettings());
  const [editForm, setEditForm] = useState({
    name: "",
    email: "",
    phone: "",
    batch: "",
    batchYear: new Date().getFullYear(),
    level: "A1",
    sessionSlot: "morning",
    classType: "group",
    deliveryMode: "physical",
    hybridOnlineSlot: "",
    branchId: "",
    status: "active",
    studentType: "",
    pathway: "",
    // The structured profile — see lib/student-profile.ts. Sent as one nested
    // object so the server's PATCH handler can merge it against the existing
    // StudentProfile row without colliding with the top-level fields above.
    profile: {
      city: "",
      stateRegion: "",
      country: "",
      dateOfBirth: "",
      gender: "",
      nationality: "",
      guardianName: "",
      guardianPhone: "",
      emergencyName: "",
      emergencyPhone: "",
    },
  });

  useEffect(() => {
    fetch("/api/admin/branches")
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => setBranches(payload?.branches || []))
      .catch(() => {});
  }, []);

  // Which (session × attendance-mode) combinations the office still runs, per
  // level — see /admin/settings. The edit form only offers what is actually
  // on, the same rule the sign-up form and the roster's Add-student form obey.
  useEffect(() => {
    fetch("/api/school/sessions")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.sessions)) setSessionCfg(data as SessionSettings);
      })
      .catch(() => {});
  }, []);

  const editBranchIsOnline = isOnlineBranch(branches.find((branch) => branch.id === editForm.branchId));
  const editMode: "physical" | "hybrid" | "online" = editBranchIsOnline
    ? "online"
    : editForm.deliveryMode === "hybrid"
      ? "hybrid"
      : "physical";
  const editSlots = TIME_SLOTS.filter((slot) => isCellEnabled(sessionCfg, editForm.level, slot, editMode));
  const editModes = (["physical", "hybrid"] as const).filter((mode) => isModeEnabled(sessionCfg, editForm.level, mode));
  const editHybridSlots = HYBRID_SESSION_SLOTS.filter(
    (slot) =>
      isCellEnabled(sessionCfg, editForm.level, slot, "hybrid") &&
      isCellEnabled(sessionCfg, editForm.level, slot, "online"),
  );
  const editSessionOptions =
    editMode === "hybrid"
      ? [
          ...editHybridSlots,
          ...(editForm.sessionSlot && !editHybridSlots.some((slot) => slot === editForm.sessionSlot)
            ? [editForm.sessionSlot]
            : []),
        ]
      : editSlots.length
        ? editSlots
        : TIME_SLOTS;

  async function issueCode() {
    if (issuingCode) return;
    setIssuingCode(true);
    setIssueCodeError(null);
    try {
      const response = await fetch(`/api/admin/students/${id}/issue-code`, { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Could not issue a student ID");
      await load(false);
    } catch (issueError) {
      setIssueCodeError(issueError instanceof Error ? issueError.message : "Could not issue a student ID");
    } finally {
      setIssuingCode(false);
    }
  }

  async function unissueCode() {
    if (unissuingCode) return;
    if (!window.confirm("Clear this student's ID? It goes back to \"NO STUDENT ID ISSUED\" until reissued — anything already printed with the old code (certificates, exam entries) keeps it.")) {
      return;
    }
    setUnissuingCode(true);
    setIssueCodeError(null);
    try {
      const response = await fetch(`/api/admin/students/${id}/unissue-code`, { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Could not clear the student ID");
      await load(false);
    } catch (unissueError) {
      setIssueCodeError(unissueError instanceof Error ? unissueError.message : "Could not clear the student ID");
    } finally {
      setUnissuingCode(false);
    }
  }

  function openEdit() {
    if (!data) return;
    const currentEnrolment = data.enrolments.find((row) => row.outcome === "ongoing");
    const admissionLabel = data.admissionEntries.find((entry) => entry.key === "batch")?.value || currentEnrolment?.batchMonth || "";
    const admissionMonthIndex = monthNameToIndex(admissionLabel);
    // The month alone — a label saved as "September 2026" carries its year separately below.
    const admissionBatch = admissionMonthIndex === null ? "" : MONTH_NAMES[admissionMonthIndex];
    const admissionYear = Number(data.admissionEntries.find((entry) => entry.key === "batchYear")?.value);
    // Same order the roster and portal read: a year written into the label, then
    // the current enrolment's year for this month, then the admission year.
    const enrolmentYear =
      currentEnrolment?.batchYear && monthNameToIndex(currentEnrolment.batchMonth) === admissionMonthIndex
        ? currentEnrolment.batchYear
        : null;
    const batchYear =
      yearFromBatchLabel(admissionLabel) ??
      enrolmentYear ??
      (Number.isInteger(admissionYear) && admissionYear > 0
        ? admissionYear
        : resolveBatchWindow(admissionBatch, { registeredAt: new Date(data.identity.registeredAt) })?.year ??
          new Date().getFullYear());
    setEditForm({
      name: data.identity.name || "",
      email: data.identity.email || "",
      phone: data.identity.phone || "",
      batch: admissionBatch,
      batchYear,
      level: data.identity.level || "A1",
      sessionSlot: data.identity.sessionSlot || "morning",
      classType: data.identity.classType || "group",
      deliveryMode: data.identity.deliveryMode === "hybrid" ? "hybrid" : "physical",
      hybridOnlineSlot: data.identity.hybridOnlineSlot || "",
      branchId: data.identity.branch?.id || "",
      status: data.identity.status || "active",
      studentType: data.identity.studentType ?? "",
      pathway: data.identity.pathway || "",
      profile: {
        city: data.profile?.city || "",
        stateRegion: data.profile?.stateRegion || "",
        country: data.profile?.country || "",
        dateOfBirth: data.profile?.dateOfBirth ? data.profile.dateOfBirth.slice(0, 10) : "",
        gender: data.profile?.gender || "",
        nationality: data.profile?.nationality || "",
        guardianName: data.profile?.guardianName || "",
        guardianPhone: data.profile?.guardianPhone || "",
        emergencyName: data.profile?.emergencyName || "",
        emergencyPhone: data.profile?.emergencyPhone || "",
      },
    });
    setEditError(null);
    setEditOpen(true);
  }

  const load = useCallback(
    async (showSpinner = true) => {
      if (!id) return;
      if (showSpinner) setLoading(true);
      try {
        const response = await fetch(`/api/admin/students/${id}/dossier`, { cache: "no-store" });
        if (response.status === 404) throw new Error("No student with that id. They may have been removed.");
        if (response.status === 403) throw new Error("You do not have permission to open student files.");
        if (!response.ok) throw new Error("Could not load this student's file");
        setData(await response.json());
        setError(null);
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Could not load this student's file");
      } finally {
        setLoading(false);
      }
    },
    [id],
  );

  const saveEdit = useCallback(async () => {
    if (!id) return;
    setEditBusy(true);
    setEditError(null);
    setEditNotice(null);
    try {
      const response = await fetch("/api/admin/students", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: id, ...editForm, branchId: editForm.branchId || null }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error || "Could not save these changes");
      // Pathway changes used to leave the tuition charge priced at whatever
      // it was before — this is the server confirming it actually re-priced
      // it, so the admin knows the fee really moved and is not stuck.
      if (json?.levelSyncWarning) {
        setEditNotice(json.levelSyncWarning);
      } else if (json?.pathwayReprice?.repriced) {
        const { from, to, level } = json.pathwayReprice;
        setEditNotice(`${level} tuition re-priced: ₦${Number(from).toLocaleString("en-NG")} → ₦${Number(to).toLocaleString("en-NG")}.`);
      } else if (json?.pathwayReprice?.reason === "already_paid") {
        const { level, to } = json.pathwayReprice;
        setEditNotice(
          "Pathway changed, but this level already has a payment allocated against it at the old price — the tuition charge was left as-is. Opened the fix-charge panel below with the new pathway's price filled in; check it and save to correct it.",
        );
        // Pre-filled, not auto-applied: a reprice after a payment is already in
        // is a real financial decision (credit? refund the difference?) that
        // belongs to the office, not something to silently rewrite.
        setFixForm({ level, amount: String(Math.round(to)), reason: `Pathway switched to ${editForm.pathway || "a new pathway"}; price was left stuck at the old one` });
        setFixOpen(true);
      }
      setEditOpen(false);
      void load(false);
    } catch (saveErr) {
      setEditError(saveErr instanceof Error ? saveErr.message : "Could not save these changes");
    } finally {
      setEditBusy(false);
    }
  }, [id, editForm, load]);

  /** Admin-authored classification chips — see lib/student-segments.ts. */
  const updateTags = useCallback(
    async (nextTags: string[]) => {
      if (!id) return;
      setTagBusy(true);
      setTagError(null);
      try {
        const response = await fetch("/api/admin/students", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ studentId: id, tags: nextTags }),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload?.error || "Unable to update tags.");
        }
        await load(false);
      } catch (error) {
        setTagError(error instanceof Error ? error.message : "Unable to update tags.");
      } finally {
        setTagBusy(false);
      }
    },
    [id, load],
  );

  const saveGrace = useCallback(
    async (clear = false) => {
      if (!id) return;
      setBalanceBusy("grace");
      setBalanceMsg(null);
      try {
        const [year, month, day] = graceInput.split("-").map(Number);
        const graceUntil =
          !clear && year && month && day
            ? new Date(year, month - 1, day, 23, 59, 59, 999).toISOString()
            : null;
        const response = await fetch(`/api/admin/students/${id}/balance`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ graceUntil }),
        });
        const json = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(json?.error || "Could not save the grace date");
        setBalanceMsg(clear ? "Grace cleared — the normal lock applies again." : "Grace date saved.");
        setGraceInput("");
        void load(false);
      } catch (graceErr) {
        setBalanceMsg(graceErr instanceof Error ? graceErr.message : "Could not save the grace date");
      } finally {
        setBalanceBusy(null);
      }
    },
    [id, graceInput, load],
  );

  const sendReminderNow = useCallback(async () => {
    if (!id) return;
    setBalanceBusy("reminder");
    setBalanceMsg(null);
    try {
      const response = await fetch(`/api/admin/students/${id}/balance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sendReminder" }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error || "Could not send the reminder");
      setBalanceMsg(
        json.sentCount > 0
          ? `Reminder sent (${json.sentCount} email${json.sentCount === 1 ? "" : "s"}).`
          : "Nothing to send — no email on file, or the balance is already clear.",
      );
      void load(false);
    } catch (remindErr) {
      setBalanceMsg(remindErr instanceof Error ? remindErr.message : "Could not send the reminder");
    } finally {
      setBalanceBusy(null);
    }
  }, [id, load]);

  const recordPayment = useCallback(async () => {
    if (!id) return;
    const amount = Math.round(Number(payForm.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      setPayMsg({ tone: "bad", text: "Enter the amount received, in whole naira." });
      return;
    }
    const requestBody = {
      studentId: id,
      amount,
      currency: "ngn",
      method: payForm.method,
      status: "completed",
      description:
        !data?.money.returningStudent && payForm.kind === "registration"
          ? `Registration fee${payForm.note.trim() ? ` — ${payForm.note.trim()}` : ""}`
          : payForm.note.trim() || "Tuition payment (recorded by office)",
    };
    const fingerprint = JSON.stringify(requestBody);
    let attempt = paymentAttemptRef.current;
    if (!attempt || attempt.fingerprint !== fingerprint) {
      attempt = { fingerprint, key: crypto.randomUUID() };
      paymentAttemptRef.current = attempt;
    }
    setPayBusy(true);
    setPayMsg(null);
    try {
      const response = await fetch("/api/admin/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...requestBody, idempotencyKey: attempt.key }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error || "Could not record that payment");
      // The route says plainly whether this opened their classes, or by how
      // much it fell short — it never returns another student's figures or any
      // school total, so this is safe to show whatever the viewer's role.
      setPayMsg(
        json.notice
          ? { tone: "ok", text: json.notice }
          : json.warning
            ? { tone: "warn", text: json.warning }
            : { tone: "ok", text: "Payment recorded." },
      );
      setPayForm({ amount: "", method: "bank_transfer", kind: "tuition", note: "" });
      paymentAttemptRef.current = null;
      setPayOpen(false);
      void load(false);
    } catch (payErr) {
      setPayMsg({
        tone: "bad",
        text: payErr instanceof Error ? payErr.message : "Could not record that payment",
      });
    } finally {
      setPayBusy(false);
    }
  }, [id, payForm, load, data?.money.returningStudent]);

  const correctTuitionCharge = useCallback(async () => {
    if (!id) return;
    const amount = Math.round(Number(fixForm.amount));
    if (!fixForm.level) {
      setFixMsg({ tone: "bad", text: "Choose which level this correction is for." });
      return;
    }
    if (!Number.isFinite(amount) || amount < 0) {
      setFixMsg({ tone: "bad", text: "Enter the correct amount, in whole naira." });
      return;
    }
    if (fixForm.reason.trim().length < 8) {
      setFixMsg({ tone: "bad", text: "Say why — at least a short sentence. This is a financial record." });
      return;
    }
    setFixBusy(true);
    setFixMsg(null);
    try {
      const response = await fetch(`/api/admin/students/${id}/tuition-charge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ level: fixForm.level, amount, reason: fixForm.reason.trim() }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error || "Could not save the corrected amount");
      setFixMsg({ tone: "ok", text: `${fixForm.level} tuition set to ${naira(amount)}.` });
      setFixForm({ level: "", amount: "", reason: "" });
      setFixOpen(false);
      void load(false);
    } catch (fixErr) {
      setFixMsg({
        tone: "bad",
        text: fixErr instanceof Error ? fixErr.message : "Could not save the corrected amount",
      });
    } finally {
      setFixBusy(false);
    }
  }, [id, fixForm, load]);

  const resetPassword = useCallback(async () => {
    if (!id) return;
    setResetBusy(true);
    setResetError(null);
    try {
      const response = await fetch(`/api/admin/students/${id}/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error || "Could not reset the password");
      setResetResult({ password: json.password, email: json.email, emailed: Boolean(json.emailed) });
      void load(false);
    } catch (resetErr) {
      setResetError(resetErr instanceof Error ? resetErr.message : "Could not reset the password");
    } finally {
      setResetBusy(false);
    }
  }, [id, load]);

  const openHoldReason = useCallback(() => {
    setHoldError(null);
    setHoldReasonDraft("");
    setHoldReasonOpen(true);
  }, []);

  const submitHoldReason = useCallback(async () => {
    if (!id) return;
    const reason = holdReasonDraft.trim();
    if (!reason) {
      setHoldError("A reason is required to hold a student back");
      return;
    }
    setHoldBusy(true);
    setHoldError(null);
    try {
      const response = await fetch("/api/admin/journey", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: id, heldBack: true, reason }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error || "Could not hold this student back");
      setHoldReasonOpen(false);
      void load(false);
    } catch (holdErr) {
      setHoldError(holdErr instanceof Error ? holdErr.message : "Could not hold this student back");
    } finally {
      setHoldBusy(false);
    }
  }, [id, load, holdReasonDraft]);

  const clearHold = useCallback(async () => {
    if (!id) return;
    setHoldBusy(true);
    setHoldError(null);
    try {
      const response = await fetch("/api/admin/journey", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: id, heldBack: false }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error || "Could not clear this hold");
      void load(false);
    } catch (holdErr) {
      setHoldError(holdErr instanceof Error ? holdErr.message : "Could not clear this hold");
    } finally {
      setHoldBusy(false);
    }
  }, [id, load]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPhotoBroken(false);
  }, [id]);

  /**
   * The live part. Twenty seconds is slow enough to be free and fast enough
   * that a payment taken at the desk shows up before the conversation ends.
   *
   * `visibilitychange` matters more than the interval does — without it a file
   * left open in a background tab keeps polling all night, which is the sort
   * of thing that gets noticed on a database bill rather than in testing.
   */
  useEffect(() => {
    if (!id) return;
    const tick = () => {
      if (document.visibilityState === "visible") void load(false);
    };
    const timer = window.setInterval(tick, 20_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [id, load]);

  if (error && !data) {
    return (
      <AdminShell>
        <div className="rounded-3xl border border-red-300 bg-red-50 p-6 text-sm text-red-700">
          <p className="font-bold">{error}</p>
          <div className="mt-4 flex gap-3">
            <button type="button" onClick={() => void load()} className="font-bold underline">
              Retry
            </button>
            <Link href="/admin/students" className="font-bold underline">
              Back to the roster
            </Link>
          </div>
        </div>
      </AdminShell>
    );
  }

  if (!data) {
    return (
      <AdminShell>
        <p className="text-sm text-[var(--muted)]">{loading ? "Opening the file…" : "Nothing to show."}</p>
      </AdminShell>
    );
  }

  const { identity, money, attendance, academics, journey, engagement, account, origin, email } = data;
  const failedEmail = email.log.filter((entry) => entry.status !== "sent").length;
  const isTravelPackage = isTravelPackagePathway(identity.pathway);

  /**
   * No photo on file → the student's portal is walled off from every class page
   * (lib/access.ts isPhotoGatedRoute / PhotoLockScreen), independently of the
   * payment gate. `identity.photoUrl` is the very field `hasProfilePhoto`
   * checks, so this is the same question the lock itself asks. Only meaningful
   * for an active student — a dropped/graduated record is not being chased.
   */
  const photoLocked = identity.status === "active" && !identity.photoUrl;

  return (
    <AdminShell>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => router.back()}
            className="text-sm font-semibold text-[var(--muted)] transition hover:text-[var(--foreground)]"
          >
            ← Back
          </button>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Live · refreshed {timeAgo(data.generatedAt)}
            </span>
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold transition hover:bg-[var(--surface)]"
            >
              Refresh
            </button>
            {/*
              LOOKING, NOT LOGGING IN. The office's standing need — "what is she
              actually seeing on her phone?" — used to be met by resetting the
              student's password and signing in as them, which locks a paying
              student out mid-call and puts a login in the audit trail under
              their name. This opens a read-only mirror instead. See
              /admin/students/[id]/remote.
            */}
            <Link
              href={`/admin/students/${id}/remote`}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold transition hover:bg-[var(--surface)]"
            >
              <EyeIcon className="h-3.5 w-3.5" />
              Remote view
            </Link>
            <Link
              href={`/admin/students/${id}/intelligence`}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold transition hover:bg-[var(--surface)]"
            >
              <SparklesIcon className="h-3.5 w-3.5" />
              Pattern
            </Link>
            <Link
              href={`/admin/students/${id}/sheet`}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold transition hover:bg-[var(--surface)]"
            >
              Result sheet
            </Link>
            <button
              type="button"
              onClick={openEdit}
              className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110"
            >
              <PencilIcon className="h-3.5 w-3.5" />
              Edit details
            </button>
          </div>
        </div>

        {/* ---- Header ---------------------------------------------------- */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="theme-dark overflow-hidden rounded-3xl border border-[var(--border)] bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800 p-6 text-white shadow-lg sm:p-8"
        >
          <div className="flex flex-wrap items-start gap-6">
            <div className="relative">
              {identity.photoUrl && !photoBroken ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={identity.photoUrl}
                  alt={identity.name}
                  className="h-28 w-28 rounded-2xl border-2 border-[var(--border)] object-cover"
                  onError={() => setPhotoBroken(true)}
                />
              ) : (
                <div className="flex h-28 w-28 items-center justify-center rounded-2xl border-2 border-dashed border-[var(--border)] text-3xl font-black text-white/40">
                  {identity.name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <span
                className={`absolute -bottom-2 -right-2 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                  identity.status === "active"
                    ? "bg-emerald-500 text-white"
                    : identity.status === "graduated"
                      ? "bg-sky-500 text-white"
                      : "bg-[var(--surface-alt)] text-[var(--foreground)]"
                }`}
              >
                {identity.status}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-mono text-xs tracking-[0.2em] text-white/50">
                {identity.studentCode ?? "NO STUDENT ID ISSUED"}
                {!identity.studentCode ? (
                  <button
                    type="button"
                    onClick={() => void issueCode()}
                    disabled={issuingCode}
                    className="rounded-full bg-amber-500 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white transition hover:brightness-110 disabled:opacity-50"
                  >
                    {issuingCode ? "Issuing…" : "Issue ID now"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void unissueCode()}
                    disabled={unissuingCode}
                    className="rounded-full border border-white/20 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white/70 transition hover:border-red-400 hover:text-red-300 disabled:opacity-50"
                  >
                    {unissuingCode ? "Clearing…" : "Unissue ID"}
                  </button>
                )}
              </p>
              {issueCodeError && (
                <p className="mt-1 text-xs font-semibold text-red-400">{issueCodeError}</p>
              )}
              <h1 className="mt-1 text-3xl font-black tracking-tight">{identity.name}</h1>
              <p className="mt-1 text-sm text-white/70">
                {identity.email}
                {identity.phone ? ` · ${identity.phone}` : ""}
              </p>
              {account.loginUpgradedByStudentAt ? (
                <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">
                  Login set by student
                  <span className="font-normal text-emerald-200/70">
                    {new Date(account.loginUpgradedByStudentAt).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                    {account.loginUpgradedFrom ? ` · was ${account.loginUpgradedFrom}` : ""}
                  </span>
                </p>
              ) : account.loginIsTemporary ? (
                <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200">
                  Temporary login — student prompted to set their own
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {[
                  identity.level,
                  identity.sessionSlot,
                  identity.classType === "private" ? "Private" : "Group",
                  identity.deliveryMode,
                  identity.branch?.name ?? "No branch",
                  programmeLabel(identity.pathway),
                  identity.status === "paused" ? "Paused" : null,
                ].filter((chip): chip is string => Boolean(chip)).map((chip) => (
                  <span
                    key={chip}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-1 text-xs font-semibold capitalize"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            </div>

            {/*
              The padlock. Shown to every admin, priced only for some.

              TWO INDEPENDENT LOCKS FEED IT. The payment gate is the one this
              badge has always shown; the photo lock (no photo on file → every
              class page walled off, see lib/access.ts) is the second, and
              leaving it out made this read "Portal open" for a student who is
              in fact shut out of everything but their profile.
            */}
            <div
              className={`rounded-2xl border px-5 py-4 ${
                money.waitingForBatch
                  ? "border-sky-400/40 bg-sky-500/10"
                  : money.lockedOut
                  ? "border-red-400/40 bg-red-500/10"
                  : photoLocked
                    ? "border-amber-400/40 bg-amber-500/10"
                    : "border-emerald-400/40 bg-emerald-500/10"
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={
                    money.waitingForBatch ? "text-sky-300" : money.lockedOut ? "text-red-300" : photoLocked ? "text-amber-300" : "text-emerald-300"
                  }
                >
                  {money.waitingForBatch || money.lockedOut || photoLocked ? <LockIcon /> : <UnlockIcon />}
                </span>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/70">
                  {money.waitingForBatch
                    ? "Waiting for intake"
                    : money.lockedOut || photoLocked
                      ? "Portal locked"
                      : "Portal open"}
                </p>
              </div>
              {money.waitingForBatch && (
                <p className="mt-2 text-sm font-bold">
                  {money.batchLabel} opens in {money.daysUntilBatchStart} day{money.daysUntilBatchStart === 1 ? "" : "s"}
                </p>
              )}
              <p className={money.waitingForBatch ? "mt-0.5 text-xs text-white/70" : "mt-2 text-sm font-bold"}>
                {money.lockedOut
                  ? PAYWALL_LABEL[money.paywall]
                  : photoLocked
                    ? "No photo on file"
                    : PAYWALL_LABEL[money.paywall]}
              </p>
              {!money.lockedOut && photoLocked && (
                <p className="mt-0.5 text-xs text-amber-200/90">Class pages walled off until a photo is added</p>
              )}
              {money.lockedOut && photoLocked && (
                <p className="mt-0.5 text-xs text-amber-200/90">Also: no photo on file</p>
              )}
              {data.viewer.canSeeMoney && money.owed !== undefined && (
                <p className="mt-0.5 text-xs text-white/60">
                  {money.owed > 0
                    ? `${naira(money.owed)} outstanding`
                    : money.owesPriorLevel
                      ? `Nothing outstanding this level — but ${naira(money.priorLevelOutstanding ?? 0)} is still open on an earlier level, which is what is keeping the portal locked`
                      : "Nothing outstanding"}
                </p>
              )}
            </div>
          </div>
        </motion.div>

        {data.viewer.canSeeMoney && (
          <LevelHistoryManager key={data.identity.id} studentId={data.identity.id} currentLevel={data.identity.level} />
        )}

        {/* ---- Vitals ---------------------------------------------------- */}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Vital
            icon={<AttendanceIcon />}
            label="Attendance"
            value={attendance.rate === null ? "No record" : `${attendance.rate}%`}
            sub={
              attendance.total === 0
                ? "Never marked on a register"
                : `${attendance.attended}/${attendance.total} sessions · ${
                    attendance.last30.rate === null ? "none in 30 days" : `${attendance.last30.rate}% last 30 days`
                  }`
            }
            tone={
              attendance.rate === null ? "neutral" : attendance.rate >= 75 ? "good" : attendance.rate >= 50 ? "warn" : "bad"
            }
          />
          <Vital
            icon={<ResultsIcon />}
            label="Average score"
            value={academics.averageScore === null ? "Unscored" : `${academics.averageScore}`}
            sub={`${academics.grades.length} graded · ${academics.submissions.length} submissions`}
            tone={
              academics.averageScore === null
                ? "neutral"
                : academics.averageScore >= 70
                  ? "good"
                  : academics.averageScore >= 50
                    ? "warn"
                    : "bad"
            }
          />
          <Vital
            icon={<WalletIcon />}
            label="Tuition"
            value={
              data.viewer.canSeeMoney && money.paid !== undefined ? naira(money.paid) : PAYWALL_LABEL[money.paywall]
            }
            sub={
              data.viewer.canSeeMoney && money.fee !== undefined
                ? `of ${naira(money.fee)}${money.returningStudent ? " this level" : ""} · deposit ${naira(money.deposit ?? 0)}`
                : "Amounts are restricted to the payments role"
            }
            tone={money.lockedOut ? "bad" : money.paywall === "fullPaid" ? "good" : "warn"}
          />
          <Vital
            icon={<ClockIcon />}
            label="With the school"
            value={`${identity.daysEnrolled}d`}
            sub={`Registered ${when(identity.registeredAt)}${
              journey.classesStartedAt ? ` · started ${when(journey.classesStartedAt)}` : " · not started yet"
            }`}
            tone={!journey.classesStartedAt && identity.daysEnrolled > 21 ? "warn" : "neutral"}
          />
        </div>

        {/*
          Photo lock, because a "Portal open / Paid in full" header otherwise
          hides it completely. The upload is a ten-second job the student does
          from their own profile; Becca chases it weekly on her own
          (lib/profile-photo-nudge.ts), and the office can set one directly
          from this student's row on /admin/students.
        */}
        {photoLocked && (
          <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
            <span className="text-amber-600">
              <CameraIcon />
            </span>
            <p className="min-w-0">
              <strong>No photo on file — this student&rsquo;s portal is photo-locked.</strong>{" "}
              They can still reach their profile, notifications and payments, but every class page shows an
              &ldquo;add your photo&rdquo; wall until one is uploaded. Becca nudges them once a week
              automatically; you can also set a photo from their <strong>Edit</strong> form on the{" "}
              <Link href="/admin/students" className="font-semibold underline">
                students list
              </Link>
              .
            </p>
          </div>
        )}

        {/* Pathway-reprice confirmation. Rendered at page level, not inside
            the Edit panel, because saving a edit closes that panel — a
            notice shown only inside it would vanish before anyone read it. */}
        {editNotice && (
          <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-emerald-300 bg-emerald-50 p-5 text-sm text-emerald-900">
            <p className="min-w-0">{editNotice}</p>
            <button
              type="button"
              onClick={() => setEditNotice(null)}
              className="ml-auto text-xs font-semibold text-emerald-700 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Deliverability warning, because this is the failure nobody sees. */}
        {(failedEmail > 0 || email.queued > 0) && (
          <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
            <span className="text-amber-600">
              <AlertIcon />
            </span>
            <p>
              <strong>Email to this student is not all getting through.</strong>{" "}
              {failedEmail > 0 && `${failedEmail} of the last ${email.log.length} attempts did not send. `}
              {email.queued > 0 && `${email.queued} message${email.queued === 1 ? "" : "s"} still sitting in the queue.`}
            </p>
          </div>
        )}

        <div className="grid gap-5 xl:grid-cols-2">
          {/* ---- Who they are ------------------------------------------- */}
          <Card title="Registration" hint={`Updated ${timeAgo(identity.updatedAt)}`}>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <Field label="Student ID" value={identity.studentCode ?? "Not issued"} />
              <Field label="Level" value={identity.level} />
              <Field label="Session" value={<span className="capitalize">{identity.sessionSlot}</span>} />
              <Field label="Class type" value={identity.classType === "private" ? "Private" : "Group"} />
              <Field label="Attending" value={<span className="capitalize">{identity.deliveryMode}</span>} />
              <Field
                label="Branch"
                value={
                  identity.branch
                    ? `${identity.branch.name}${identity.branch.location ? ` · ${identity.branch.location}` : ""}`
                    : "None selected"
                }
              />
              <Field label="Programme" value={programmeLabel(identity.pathway)} />
              <Field label="Pathway" value={identity.pathway} />
              <TutorField
                studentId={identity.id}
                current={
                  identity.tutor
                    ? { id: identity.tutor.id, name: identity.tutor.name, status: identity.tutor.status }
                    : null
                }
                onChanged={() => void load(false)}
              />
              {identity.classType === "group" ? (
                <SignupSetField studentId={identity.id} current={identity.signupSet} onChanged={() => void load(false)} />
              ) : null}
              {identity.deliveryMode === "hybrid" || identity.deliveryMode === "online" ? (
                <CoTutorsField
                  studentId={identity.id}
                  primaryTutorId={identity.tutor?.id ?? null}
                  current={identity.coTutors}
                  level={identity.level}
                  onlineSlot={identity.deliveryMode === "online" ? identity.sessionSlot : identity.hybridOnlineSlot}
                  sharingEnabled={data.viewer.sharedStudentsEnabled}
                  onChanged={() => void load(false)}
                />
              ) : null}
              <Field label="Exam readiness" value={`${identity.examReadiness}%`} />
              <Field label="Registered" value={when(identity.registeredAt)} />
              <Field label="Graduated" value={when(identity.graduationDate)} />
              <Field
                label="Came from"
                value={origin ? `${origin.source} enquiry · ${when(origin.enquiredAt)}` : "Direct signup"}
              />
            </div>
            <p className="mt-5 border-t border-[var(--border)] pt-4 text-xs text-[var(--muted)]">
              Goal: {identity.outcome}
            </p>
          </Card>

          {/* ---- Money --------------------------------------------------- */}
          <Card
            title="Payments"
            hint={
              data.viewer.canSeeMoney
                ? `${money.payments?.length ?? 0} transactions`
                : data.viewer.canRecordPayment
                  ? "Record a payment"
                  : "Restricted"
            }
          >
            {!data.viewer.canSeeMoney ? (
              <div className="flex items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)]/40 p-4 text-sm text-[var(--muted)]">
                <span className="text-[var(--muted)]">
                  <ShieldIcon />
                </span>
                {data.viewer.canRecordPayment ? (
                  <p>
                    This student is{" "}
                    <strong>{PAYWALL_LABEL[money.paywall].toLowerCase()}</strong>
                    {money.lockedOut ? " and their portal is locked" : ""}. Record a payment they have
                    made below and, once the tuition deposit is met, their classes open. The running
                    totals and payment history live with the fee book.
                  </p>
                ) : (
                  <p>
                    Amounts are visible only to an admin with the payments capability. You can still
                    see that this student is{" "}
                    <strong>{PAYWALL_LABEL[money.paywall].toLowerCase()}</strong>, which is what
                    decides whether their portal is locked.
                  </p>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-4">
                  <Field label={money.returningStudent ? "This level" : "Tuition"} value={naira(money.fee ?? 0)} />
                  <Field label="Paid" value={naira(money.paid ?? 0)} />
                  <Field
                    label="Outstanding"
                    value={
                      <span className={(money.owed ?? 0) > 0 ? "text-red-600" : "text-emerald-600"}>
                        {naira(money.owed ?? 0)}
                      </span>
                    }
                  />
                </div>
                {money.returningStudent && (
                  <p className="mt-3 text-xs text-[var(--muted)]">
                    Registration was paid once, on the previous level. Earlier tuition stays on the file
                    and does not count toward {identity.level}.
                  </p>
                )}
                <div className="mt-5 space-y-2">
                  {(money.payments ?? []).length === 0 && (
                    <p className="text-sm text-[var(--muted)]">
                      {money.returningStudent
                        ? `No ${identity.level} tuition has been recorded yet.`
                        : "No payment has ever been recorded for this student."}
                    </p>
                  )}
                  {(money.payments ?? []).map((payment) => (
                    <div
                      key={payment.id}
                      className="flex items-center justify-between gap-3 border-b border-[var(--border)]/60 pb-2 last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{naira(payment.amount)}</p>
                        <p className="text-xs text-[var(--muted)]">
                          {payment.method} · {when(payment.createdAt)}
                          {payment.description ? ` · ${payment.description}` : ""}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                          payment.status === "completed"
                            ? "bg-emerald-100 text-emerald-700"
                            : payment.status === "partial"
                              ? "bg-amber-100 text-amber-800"
                              : payment.status === "pending"
                                ? "bg-amber-100 text-amber-700"
                                : "bg-red-100 text-red-700"
                        }`}
                      >
                        {payment.status === "partial" ? "part-payment" : payment.status}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {data.viewer.canRecordPayment && (
              <>
              <div className="mt-4 border-t border-[var(--border)] pt-4">
                {!payOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPayOpen(true);
                      setPayMsg(null);
                    }}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] transition hover:bg-[var(--surface-alt)]"
                  >
                    Record a payment
                  </button>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-[var(--muted)]">
                      {money.returningStudent
                        ? `A payment made in cash or by bank transfer. Registration was paid on the previous level — this records ${identity.level} tuition only.`
                        : `A payment made in cash or by bank transfer. This records it against ${identity.name.split(" ")[0]}; a tuition payment opens their classes once the deposit is met.`}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-semibold text-[var(--muted)]">
                        Amount received (₦)
                        <input
                          inputMode="numeric"
                          value={payForm.amount}
                          onChange={(event) =>
                            setPayForm((form) => ({
                              ...form,
                              amount: event.target.value.replace(/[^0-9]/g, ""),
                            }))
                          }
                          placeholder="e.g. 90000"
                          className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-[var(--muted)]">
                        Method
                        <select
                          value={payForm.method}
                          onChange={(event) =>
                            setPayForm((form) => ({ ...form, method: event.target.value }))
                          }
                          className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]"
                        >
                          <option value="bank_transfer">Bank transfer</option>
                          <option value="cash">Cash</option>
                          <option value="pos">POS / card</option>
                          <option value="other">Other</option>
                        </select>
                      </label>
                      {!money.returningStudent && (
                      <label className="block text-xs font-semibold text-[var(--muted)]">
                        For
                        <select
                          value={payForm.kind}
                          onChange={(event) =>
                            setPayForm((form) => ({
                              ...form,
                              kind: event.target.value === "registration" ? "registration" : "tuition",
                            }))
                          }
                          className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]"
                        >
                          <option value="tuition">Tuition</option>
                          <option value="registration">Registration fee</option>
                        </select>
                      </label>
                      )}
                      <label className="block text-xs font-semibold text-[var(--muted)]">
                        Note (optional)
                        <input
                          value={payForm.note}
                          onChange={(event) =>
                            setPayForm((form) => ({ ...form, note: event.target.value }))
                          }
                          placeholder="Teller ref, who paid…"
                          className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]"
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={payBusy}
                        onClick={() => void recordPayment()}
                        className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        {payBusy ? "Recording…" : "Record payment"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPayOpen(false);
                          setPayMsg(null);
                        }}
                        className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--muted)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {payMsg && (
                  <p
                    className={`mt-3 rounded-xl px-3 py-2 text-sm ${
                      payMsg.tone === "ok"
                        ? "bg-emerald-500/10 text-emerald-800"
                        : payMsg.tone === "warn"
                          ? "bg-amber-500/10 text-amber-800"
                          : "bg-red-500/10 text-red-700"
                    }`}
                  >
                    {payMsg.text}
                  </p>
                )}
              </div>

              <div className="mt-4 border-t border-[var(--border)] pt-4">
                {!fixOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFixOpen(true);
                      setFixMsg(null);
                      const current = (data.money.charges ?? []).find((charge) => charge.level === identity.level);
                      setFixForm({ level: identity.level, amount: current ? String(current.amount) : "", reason: "" });
                    }}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--muted)] transition hover:bg-[var(--surface-alt)]"
                  >
                    Correct a level&rsquo;s tuition amount
                  </button>
                ) : (
                  <div className="space-y-3 rounded-2xl border border-amber-300/60 bg-amber-50/60 p-4">
                    <p className="text-xs text-[var(--muted)]">
                      This changes what <strong>{identity.name.split(" ")[0]}</strong> is actually charged for a
                      level — it is not the same as recording a payment. Use it when a charge was raised wrong
                      (wrong branch, wrong class type, an import error), not to make the outstanding balance match
                      an expectation: a balance that looks low is usually a real credit from an earlier
                      overpayment rolling forward, not a mistake. Every change here is logged with who made it
                      and why.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-xs font-semibold text-[var(--muted)]">
                        Level
                        <select
                          value={fixForm.level}
                          onChange={(event) => {
                            const level = event.target.value;
                            const current = (data.money.charges ?? []).find((charge) => charge.level === level);
                            setFixForm((form) => ({ ...form, level, amount: current ? String(current.amount) : "" }));
                          }}
                          className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]"
                        >
                          <option value="">Choose a level…</option>
                          {Array.from(
                            new Set([identity.level, ...(data.money.charges ?? []).map((charge) => charge.level)]),
                          ).map((level) => (
                            <option key={level} value={level}>
                              {level}
                              {(data.money.charges ?? []).find((charge) => charge.level === level)
                                ? ` — currently ${naira(
                                    (data.money.charges ?? []).find((charge) => charge.level === level)!.amount,
                                  )}`
                                : " — no charge on file yet"}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-[var(--muted)]">
                        Correct amount (₦) — starts at what is charged now; change it to what it should be
                        <input
                          inputMode="numeric"
                          value={fixForm.amount}
                          onChange={(event) =>
                            setFixForm((form) => ({ ...form, amount: event.target.value.replace(/[^0-9]/g, "") }))
                          }
                          placeholder="No charge on file yet — enter the amount"
                          className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-[var(--muted)] sm:col-span-2">
                        Reason (required — goes on the audit record)
                        <input
                          value={fixForm.reason}
                          onChange={(event) => setFixForm((form) => ({ ...form, reason: event.target.value }))}
                          placeholder="e.g. Raised at the wrong branch rate during import; price book says ₦180,000 for Online B1."
                          className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2 text-sm text-[var(--foreground)]"
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={fixBusy}
                        onClick={() => void correctTuitionCharge()}
                        className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        {fixBusy ? "Saving…" : "Save correction"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFixOpen(false);
                          setFixMsg(null);
                        }}
                        className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--muted)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {fixMsg && (
                  <p
                    className={`mt-3 rounded-xl px-3 py-2 text-sm ${
                      fixMsg.tone === "ok" ? "bg-emerald-500/10 text-emerald-800" : "bg-red-500/10 text-red-700"
                    }`}
                  >
                    {fixMsg.text}
                  </p>
                )}
              </div>
              </>
            )}
          </Card>

          {/* ---- Tuition balance & reminders (part-payers, and every
                Travel Package student regardless of payment state) -------
                Travel Package doesn't fit the ladder's "deposit cleared,
                fee still open" shape — a student who hasn't paid anything
                yet, or who's already paid in full, still has one portal to
                keep open or lock, so the office needs grace and reminder
                controls on their file whatever stage they're at, not just
                while they're mid-part-payment. */}
          {data.viewer.canSeeMoney && (money.partPayer || isTravelPackage) ? (
            <Card
              title="Tuition balance & reminders"
              hint={isTravelPackage ? "Travel Package — one flat fee, grace keeps the portal open" : "Part-payment — balance owed"}
            >
              <div className="grid grid-cols-3 gap-4">
                <Field label="Outstanding" value={<span className="text-red-600">{naira(money.owed ?? 0)}</span>} />
                <Field label="Paid" value={`${money.feeProgressPercent ?? 0}% of ${naira(money.fee ?? 0)}`} />
                <Field
                  label="Access"
                  value={
                    money.balanceLockActive ? (
                      <span className="text-red-600">On hold</span>
                    ) : money.graceUntil && new Date(money.graceUntil) > new Date() ? (
                      <span className="text-amber-600">Grace</span>
                    ) : (
                      <span className="text-emerald-600">Open</span>
                    )
                  }
                />
              </div>

              <p className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)]/40 p-3 text-sm">
                {money.balanceLockActive
                  ? `Portal access has been on hold since ${when(money.balanceLockAt!)} — settling the balance (or granting grace below) restores it.`
                  : money.graceUntil && new Date(money.graceUntil) > new Date()
                    ? `Lock suppressed by grace until ${when(money.graceUntil)}. The normal lock date is ${money.balanceLockAt ? when(money.balanceLockAt) : "—"}.`
                    : money.balanceLockAt
                      ? `Access locks on ${when(money.balanceLockAt)} (30 days after classes started) unless the balance is cleared.`
                      : "No lock date — classes have not started yet."}
              </p>

              {/* Reminder history — emails and in-app notices. */}
              <div className="mt-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Reminders sent</p>
                {(() => {
                  const balanceKeys = new Set([
                    "balance-notice",
                    "balance-warning",
                    "balance-final",
                    "payment-notice",
                    "payment-warning",
                    "payment-final",
                  ]);
                  const rows = [
                    ...email.log
                      .filter((entry) => entry.type.startsWith("fee_reminder"))
                      .map((entry) => ({
                        id: `e-${entry.id}`,
                        at: entry.createdAt,
                        label: `Email · ${entry.type.replace("fee_reminder_", "").replace("d", "-day")}`,
                        failed: entry.status !== "sent",
                      })),
                    ...engagement.notifications
                      .filter((n) => n.dedupeKey && balanceKeys.has(n.dedupeKey))
                      .map((n) => ({
                        id: `n-${n.id}`,
                        at: n.createdAt,
                        label: `In-app · ${n.title}`,
                        failed: false,
                      })),
                  ].sort((a, b) => +new Date(b.at) - +new Date(a.at));

                  if (rows.length === 0) {
                    return <p className="mt-1 text-sm text-[var(--muted)]">None sent yet.</p>;
                  }
                  return (
                    <ul className="mt-1 space-y-1.5">
                      {rows.map((row) => (
                        <li key={row.id} className="flex items-center justify-between gap-3 text-sm">
                          <span className={row.failed ? "text-red-600" : ""}>
                            {row.label}
                            {row.failed ? " (failed)" : ""}
                          </span>
                          <span className="shrink-0 text-xs text-[var(--muted)]">{when(row.at)}</span>
                        </li>
                      ))}
                    </ul>
                  );
                })()}
              </div>

              {/* Controls */}
              <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-[var(--border)] pt-4">
                <label className="text-sm">
                  <span className="block text-xs font-semibold text-[var(--muted)]">Grant grace until</span>
                  <input
                    type="date"
                    value={graceInput}
                    onChange={(event) => setGraceInput(event.target.value)}
                    className="mt-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => saveGrace(false)}
                  disabled={balanceBusy !== null || !graceInput}
                  className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {balanceBusy === "grace" ? "Saving…" : "Save grace"}
                </button>
                {money.graceUntil ? (
                  <button
                    type="button"
                    onClick={() => saveGrace(true)}
                    disabled={balanceBusy !== null}
                    className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
                  >
                    Clear grace
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={sendReminderNow}
                  disabled={balanceBusy !== null}
                  className="rounded-lg border border-amber-500 px-4 py-2 text-sm font-semibold text-amber-600 disabled:opacity-50"
                >
                  {balanceBusy === "reminder" ? "Sending…" : "Send reminder now"}
                </button>
              </div>
              {balanceMsg ? <p className="mt-3 text-sm text-[var(--muted)]">{balanceMsg}</p> : null}
            </Card>
          ) : null}

          {/* ---- Attendance ---------------------------------------------- */}
          <Card title="Attendance" hint={`Last ${attendance.recent.length} sessions`}>
            {attendance.recent.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">
                This student has never appeared on a register. If their class has started, that is worth a phone call.
              </p>
            ) : (
              <div className="space-y-2">
                {attendance.recent.map((record) => (
                  <div
                    key={record.id}
                    className="flex items-center justify-between gap-3 border-b border-[var(--border)]/60 pb-2 last:border-0"
                  >
                    <p className="text-sm">{when(record.date)}</p>
                    <div className="flex items-center gap-2">
                      {record.notes && <span className="text-xs text-[var(--muted)]">{record.notes}</span>}
                      <span
                        className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                          record.status === "present"
                            ? "bg-emerald-100 text-emerald-700"
                            : record.status === "late"
                              ? "bg-amber-100 text-amber-700"
                              : record.status === "excused"
                                ? "bg-sky-100 text-sky-700"
                                : "bg-red-100 text-red-700"
                        }`}
                      >
                        {record.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* ---- Academics ------------------------------------------------ */}
          <Card title="Results" hint={`${academics.certificates.length} certificates`}>
            <div className="space-y-4">
              {academics.grades.length === 0 && academics.submissions.length === 0 && (
                <p className="text-sm text-[var(--muted)]">Nothing has been graded or submitted yet.</p>
              )}

              {academics.grades.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Grades</p>
                  <div className="mt-2 space-y-1.5">
                    {academics.grades.slice(0, 8).map((grade) => (
                      <div key={grade.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="capitalize text-[var(--muted)]">{grade.type}</span>
                        <span className="font-bold">
                          {grade.score}
                          {grade.grade ? ` · ${grade.grade}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {academics.submissions.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Submissions</p>
                  <div className="mt-2 space-y-1.5">
                    {academics.submissions.slice(0, 6).map((submission) => (
                      <div key={submission.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate text-[var(--muted)]">{submission.title}</span>
                        <span className={`shrink-0 font-bold ${submission.score === null ? "text-amber-600" : ""}`}>
                          {submission.score === null ? "Ungraded" : submission.score}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {academics.certificates.length > 0 && (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Certificates</p>
                  <div className="mt-2 space-y-1.5">
                    {academics.certificates.map((certificate) => (
                      <div key={certificate.id} className="flex items-center gap-2 text-sm">
                        <span className="text-[var(--accent)]">
                          <CertificateIcon />
                        </span>
                        <span className="capitalize">
                          {certificate.level} {certificate.kind} · {certificate.award}
                        </span>
                        <span className="ml-auto font-mono text-xs text-[var(--muted)]">{certificate.serial}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Card>

          {/* ---- Journey -------------------------------------------------- */}
          <Card title="Journey" hint={journey.germanyGoal ? `Goal: ${journey.germanyGoal}` : "No goal set"}>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <Field label="Classes started" value={when(journey.classesStartedAt)} />
              <Field
                label="Confirmed by"
                value={journey.startConfirmedVia ? <span className="capitalize">{journey.startConfirmedVia}</span> : "—"}
              />
              <Field label="Level closed" value={journey.levelCompletedFor ?? "—"} />
              <Field
                label={'Said "not yet"'}
                value={
                  <span className={journey.notStartedCount >= 3 ? "text-amber-600" : undefined}>
                    {journey.notStartedCount} time{journey.notStartedCount === 1 ? "" : "s"}
                  </span>
                }
              />
              <Field
                label="Hold"
                value={journey.heldBackAt ? <span className="text-red-600">Held back</span> : "—"}
              />
            </div>
            {journey.notStartedReason && (
              <p className="mt-4 rounded-2xl bg-[var(--surface)]/40 p-3 text-sm text-[var(--muted)]">
                Last reason given: “{journey.notStartedReason}”
              </p>
            )}
            {journey.heldBackAt && (
              <p className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800">
                Held back since {when(journey.heldBackAt)}: “{journey.heldBackReason}”
              </p>
            )}
            <div className="mt-4 flex items-center gap-3">
              {journey.heldBackAt ? (
                <button
                  type="button"
                  onClick={clearHold}
                  disabled={holdBusy}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-alt)] disabled:opacity-40"
                >
                  {holdBusy ? "…" : "Clear hold"}
                </button>
              ) : !holdReasonOpen ? (
                <button
                  type="button"
                  onClick={openHoldReason}
                  disabled={holdBusy}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--surface-alt)] disabled:opacity-40"
                >
                  Hold back this level
                </button>
              ) : null}
              {!journey.heldBackAt && !holdReasonOpen && holdError && <span className="text-sm text-red-600">{holdError}</span>}
            </div>
            {!journey.heldBackAt && holdReasonOpen && (
              <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-4">
                <label htmlFor="hold-back-reason" className="text-sm font-semibold text-[var(--foreground)]">
                  Why is this student being held back?
                </label>
                <p className="mt-0.5 text-xs text-[var(--muted)]">Shown to other admins, not the student.</p>
                <textarea
                  id="hold-back-reason"
                  value={holdReasonDraft}
                  onChange={(e) => setHoldReasonDraft(e.target.value)}
                  rows={2}
                  autoFocus
                  className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-sm text-[var(--foreground)]"
                  placeholder="e.g. Missed the October A2 batch; re-seated in the November A1 batch."
                />
                {holdError && <p className="mt-1.5 text-sm text-red-600">{holdError}</p>}
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={submitHoldReason}
                    disabled={holdBusy}
                    className="rounded-full btn-glow px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
                  >
                    {holdBusy ? "…" : "Confirm hold"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHoldReasonOpen(false)}
                    disabled={holdBusy}
                    className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--surface-alt)] disabled:opacity-40"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {journey.germanyGoalNote && (
              <p className="mt-3 text-sm text-[var(--muted)]">In their words: “{journey.germanyGoalNote}”</p>
            )}

            <div className="mt-5 space-y-2 border-t border-[var(--border)] pt-4">
              {journey.events.length === 0 && (
                <p className="text-sm text-[var(--muted)]">Nothing has been recorded on their map yet.</p>
              )}
              {journey.events.slice(0, 8).map((event) => (
                <div key={event.id} className="flex items-start gap-3">
                  <span className="mt-0.5 text-[var(--accent)]">
                    <MapIcon />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{event.label}</p>
                    <p className="text-xs text-[var(--muted)]">
                      {when(event.occurredAt)} · {event.source}
                      {event.detail ? ` · ${event.detail}` : ""}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* ---- Email trail ---------------------------------------------- */}
          <Card title="Email we have sent them" hint={`${email.queued} queued`}>
            {email.log.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">
                No email has ever been attempted to this address. If they registered recently, the confirmation should
                appear here within a minute of signing up.
              </p>
            ) : (
              <div className="space-y-2">
                {email.log.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-3 border-b border-[var(--border)]/60 pb-2 last:border-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{entry.subject}</p>
                      <p className="text-xs text-[var(--muted)]">
                        {entry.type} · {when(entry.createdAt)}
                      </p>
                      {entry.errorMessage && <p className="mt-0.5 text-xs text-red-600">{entry.errorMessage}</p>}
                    </div>
                    <span className={`mt-0.5 shrink-0 ${entry.status === "sent" ? "text-emerald-600" : "text-red-600"}`}>
                      {entry.status === "sent" ? <CheckCircleIcon /> : <CrossCircleIcon />}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* ---- Account & security ---------------------------------------- */}
          <Card title="Account" hint={account.userId ? "Signed-in user" : "No login"}>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <Field label="Account created" value={when(account.accountCreatedAt)} />
              <Field
                label="Password set"
                value={account.passwordClaimed ? "Yes" : "Never claimed"}
              />
              <Field label="Two-factor" value={account.twoFactorOn ? "On" : "Off"} />
              <Field label="Finished the tour" value={when(account.welcomeTourSeenAt)} />
              <Field label="Last opened their map" value={when(account.lastJourneySeenAt)} />
              <Field label="Notifications sent" value={`${engagement.notifications.length}`} />
            </div>

            {account.userId && (
              <div className="mt-5 border-t border-[var(--border)] pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setResetError(null);
                    setResetResult(null);
                    setResetOpen(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-bold uppercase tracking-wide text-[var(--foreground)] transition hover:bg-[var(--surface-alt)]"
                >
                  <LockIcon className="h-3.5 w-3.5" />
                  Reset their password
                </button>
                <p className="mt-2 text-xs text-[var(--muted)]">
                  For when they&apos;ve called in locked out. Sets a new password immediately and emails it to them — no
                  waiting on the self-service reset link.
                </p>
              </div>
            )}

            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <a
                href={`/api/admin/students/${id}/enrolment-letter`}
                className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-bold uppercase tracking-wide text-[var(--foreground)] transition hover:bg-[var(--surface-alt)]"
              >
                Proof-of-enrolment letter
              </a>
              <p className="mt-2 text-xs text-[var(--muted)]">
                For a visa office, embassy, or employer — stamped and signed, with their level, pathway and
                enrolment date. Only available once they have paid tuition, in full or in part.
              </p>
            </div>

            {engagement.videos.length > 0 && (
              <div className="mt-5 border-t border-[var(--border)] pt-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">
                  Last watched
                </p>
                <div className="mt-2 space-y-1.5">
                  {engagement.videos.slice(0, 5).map((video) => (
                    <div key={video.id} className="flex items-center gap-2 text-sm">
                      <span className="text-[var(--accent)]">
                        <PulseIcon />
                      </span>
                      <span className="min-w-0 truncate">{video.title}</span>
                      <span className="ml-auto shrink-0 text-xs text-[var(--muted)]">
                        {video.completed ? "finished" : `${Math.round(video.positionSeconds / 60)}m in`} ·{" "}
                        {timeAgo(video.updatedAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>

          {/* ---- Enrolment history — see lib/student-enrolment.ts ---------- */}
          <Card
            title="Enrolment history"
            hint={
              data.enrolments.length === 1
                ? "1 stint on record"
                : `${data.enrolments.length} stints on record`
            }
          >
            {data.enrolments.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">
                No enrolment history yet — this account predates the enrolment ledger and has not been
                backfilled.
              </p>
            ) : (
              <div className="space-y-3">
                {data.enrolments.map((row) => {
                  const ongoing = row.outcome === "ongoing";
                  return (
                    <div
                      key={row.id}
                      className={`rounded-2xl border px-4 py-3 ${
                        ongoing
                          ? "border-[var(--accent)]/40 bg-[var(--accent-soft)]"
                          : "border-[var(--border)] bg-[var(--background)]"
                      }`}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="font-bold text-[var(--foreground)]">
                          {row.level}
                          {row.batchMonth ? ` · ${row.batchMonth}${row.batchYear ? ` ${row.batchYear}` : ""}` : ""}
                        </p>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                            ongoing
                              ? "bg-[var(--accent)] text-white"
                              : row.outcome === "completed"
                                ? "bg-emerald-100 text-emerald-700"
                                : "bg-[var(--surface-soft)] text-[var(--muted)]"
                          }`}
                        >
                          {ongoing ? "Ongoing" : row.outcome}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        {row.branchName ?? "No branch on record"} · {row.classType} · {row.sessionSlot} ·{" "}
                        {row.deliveryMode}
                        {row.tutorName ? ` · ${row.tutorName}` : ""}
                      </p>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        {when(row.startedAt)} – {ongoing ? "now" : when(row.endedAt)}
                        {row.feeSnapshot ? ` · ${naira(row.feeSnapshot)}` : ""}
                      </p>
                      {row.outcomeNote ? (
                        <p className="mt-1 text-xs italic text-[var(--muted)]">{row.outcomeNote}</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* ---- Profile — see lib/student-profile.ts --------------------- */}
          <Card title="Profile" hint="Edit from the Edit button above">
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <Field label="Phone" value={data.profile?.phone} />
              <Field label="WhatsApp" value={data.profile?.whatsapp} />
              <Field
                label="Location"
                value={[data.profile?.city, data.profile?.stateRegion, data.profile?.country].filter(Boolean).join(", ")}
              />
              <Field label="Date of birth" value={data.profile?.dateOfBirth ? when(data.profile.dateOfBirth) : null} />
              <Field label="Gender" value={data.profile?.gender} />
              <Field label="Nationality" value={data.profile?.nationality} />
              <Field
                label="Guardian"
                value={[data.profile?.guardianName, data.profile?.guardianPhone].filter(Boolean).join(" — ")}
              />
              <Field
                label="Emergency contact"
                value={[data.profile?.emergencyName, data.profile?.emergencyPhone].filter(Boolean).join(" — ")}
              />
              <Field label="Heard about us via" value={data.profile?.heardFrom} />
            </div>

            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Classification</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {data.segments
                  .filter((seg) => seg !== "group" && seg !== "campus")
                  .map((seg) => (
                    <span
                      key={seg}
                      className="inline-flex items-center rounded-full bg-[var(--surface-soft)] px-2.5 py-1 text-xs font-medium text-[var(--muted)]"
                    >
                      {SEGMENT_LABELS[seg] ?? seg}
                    </span>
                  ))}
                {data.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-ink)]"
                  >
                    {tag}
                    <button
                      type="button"
                      aria-label={`Remove tag ${tag}`}
                      disabled={tagBusy}
                      onClick={() => void updateTags(data.tags.filter((t) => t !== tag))}
                      className="opacity-60 hover:opacity-100"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <form
                  className="inline-flex items-center gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const value = tagDraft.trim().toLowerCase();
                    if (value && !data.tags.includes(value)) void updateTags([...data.tags, value]);
                    setTagDraft("");
                  }}
                >
                  <input
                    value={tagDraft}
                    onChange={(event) => setTagDraft(event.target.value)}
                    placeholder="Add a tag…"
                    disabled={tagBusy}
                    className="w-28 rounded-full border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs"
                  />
                </form>
              </div>
              {tagError ? <p className="mt-2 text-sm text-[var(--danger)]">{tagError}</p> : null}
            </div>
          </Card>

          {/* ---- Admission form ------------------------------------------- */}
          <Card title="Admission form" hint={`${data.admissionEntries.length} fields`}>
            {data.admissionEntries.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">Nothing beyond the basics was collected at signup.</p>
            ) : (
              <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
                {data.admissionEntries.map((entry) => (
                  <Field key={entry.key} label={labelFor(entry.key)} value={entry.value} />
                ))}
              </div>
            )}
            <p className="mt-5 border-t border-[var(--border)] pt-4 text-xs text-[var(--muted)]">
              <span className="mr-1.5 inline-block align-middle">
                <ShieldIcon />
              </span>
              Uploaded ID documents are recorded here by file name only. The scans themselves are not displayed on this
              screen.
            </p>
          </Card>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href="/admin/students"
            className="rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition hover:bg-[var(--surface)]"
          >
            Back to the roster
          </Link>
          {identity.email && (
            <a
              href={`mailto:${identity.email}`}
              className="flex items-center gap-2 rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition hover:bg-[var(--surface)]"
            >
              <MailIcon />
              Email {identity.name.split(" ")[0]}
            </a>
          )}
        </div>
      </div>

      {resetOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          onClick={() => !resetBusy && setResetOpen(false)}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            {!resetResult ? (
              <>
                <h2 className="text-lg font-bold text-[var(--foreground)]">Reset {identity.name.split(" ")[0]}&apos;s password?</h2>
                <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
                  This sets a brand new password immediately — their old one stops working — and emails it to{" "}
                  <span className="font-semibold text-[var(--foreground)]">{identity.email ?? "their address"}</span>{" "}
                  right away.
                </p>
                {resetError && <p className="mt-3 text-sm font-semibold text-[var(--danger)]">{resetError}</p>}
                <div className="mt-5 flex justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setResetOpen(false)}
                    disabled={resetBusy}
                    className="rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition hover:bg-[var(--surface-alt)] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void resetPassword()}
                    disabled={resetBusy}
                    className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                  >
                    {resetBusy ? "Resetting…" : "Reset password"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-lg font-bold text-[var(--foreground)]">New password set</h2>
                <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
                  {resetResult.emailed
                    ? `Emailed to ${resetResult.email}.`
                    : `Could not email ${resetResult.email} — read it out or send it another way.`}
                </p>
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Password</p>
                  <p className="mt-1 select-all break-all font-mono text-base font-semibold text-[var(--foreground)]">
                    {resetResult.password}
                  </p>
                </div>
                <div className="mt-5 flex justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(resetResult.password);
                    }}
                    className="rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition hover:bg-[var(--surface-alt)]"
                  >
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetOpen(false)}
                    className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110"
                  >
                    Done
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {editOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
          onClick={() => !editBusy && setEditOpen(false)}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-2xl rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-[var(--foreground)]">Edit {identity.name.split(" ")[0]}&apos;s details</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Saved changes take effect immediately — the student sees them the next time they open their portal.
            </p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Name</span>
                <input
                  value={editForm.name}
                  onChange={(event) => setEditForm((form) => ({ ...form, name: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Email</span>
                <input
                  value={editForm.email}
                  onChange={(event) => setEditForm((form) => ({ ...form, email: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Phone</span>
                <input
                  value={editForm.phone}
                  onChange={(event) => setEditForm((form) => ({ ...form, phone: event.target.value }))}
                  placeholder="e.g. 0812 345 6789"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Batch</span>
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <select
                    value={editForm.batch}
                    onChange={(event) => {
                      const batch = event.target.value;
                      // A new month starts on the year it plainly means today
                      // (see nearestBatchYear); the year box can still override it.
                      setEditForm((form) => ({
                        ...form,
                        batch,
                        batchYear: batch && batch !== form.batch ? nearestBatchYear(batch) ?? form.batchYear : form.batchYear,
                      }));
                    }}
                    aria-label="Batch month"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  >
                    <option value="">No batch</option>
                    {MONTH_NAMES.map((month) => (
                      <option key={month} value={month}>
                        {month}
                      </option>
                    ))}
                  </select>
                  <select
                    value={editForm.batchYear}
                    disabled={!editForm.batch}
                    onChange={(event) =>
                      setEditForm((form) => ({ ...form, batchYear: Number(event.target.value) || form.batchYear }))
                    }
                    aria-label="Batch year"
                    className="rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm disabled:opacity-50"
                  >
                    {batchYearChoices(editForm.batchYear).map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="block text-xs font-normal text-[var(--muted)]">
                  {editForm.batch
                    ? `Saves as ${editForm.batch} ${editForm.batchYear}. `
                    : ""}
                  Changing the batch or its year updates this student&apos;s roster, current enrolment, portal lock and first
                  class day together.
                </span>
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Level</span>
                <select
                  value={editForm.level}
                  onChange={(event) => setEditForm((form) => ({ ...form, level: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  {["A1", "A2", "B1", "B2", "C1", "C2"].map((level) => (
                    <option key={level} value={level}>{level}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Session</span>
                <select
                  value={editForm.sessionSlot}
                  onChange={(event) =>
                    setEditForm((form) => ({
                      ...form,
                      sessionSlot: event.target.value,
                      ...(form.deliveryMode === "hybrid" ? { hybridOnlineSlot: event.target.value } : {}),
                    }))
                  }
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  {editSessionOptions.map((slot) => (
                    <option key={slot} value={slot}>
                      {SLOT_DEFAULTS[slot as keyof typeof SLOT_DEFAULTS]?.label ?? slot}
                    </option>
                  ))}
                </select>
                {editMode === "hybrid" ? (
                  <span className="block text-xs font-normal text-[var(--muted)]">
                    New hybrid session choices use the same morning or evening time online and on campus. Existing schedules stay unchanged unless you edit them.
                  </span>
                ) : editSlots.length > 0 && editSlots.length < TIME_SLOTS.length && (
                  <span className="block text-xs font-normal text-[var(--muted)]">
                    Some sessions are switched off for {editForm.level} · {editMode === "physical" ? "on campus" : editMode} on Settings.
                    Changing Delivery mode or Branch can reveal others (e.g. Weekend).
                  </span>
                )}
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Class type</span>
                <select
                  value={editForm.classType}
                  onChange={(event) => setEditForm((form) => ({ ...form, classType: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  <option value="group">Group class</option>
                  <option value="private">Private (one-to-one)</option>
                </select>
                {editForm.classType === "private" && (
                  <span className="block text-xs font-normal text-[var(--muted)]">
                    Private students follow no group timetable — their calendar comes only from sessions booked
                    on the tutor&apos;s Private classes page.
                  </span>
                )}
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Branch</span>
                <select
                  value={editForm.branchId}
                  onChange={(event) => setEditForm((form) => ({ ...form, branchId: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  <option value="">Unassigned</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>{branch.name}</option>
                  ))}
                </select>
                <span className="block text-xs font-normal text-[var(--muted)]">
                  To move this student fully online, pick the <span className="font-semibold">Online</span> branch —
                  that sets Delivery mode below automatically.
                </span>
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Delivery mode</span>
                {editBranchIsOnline ? (
                  <div className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--muted)]">
                    Online — set automatically by the Online branch
                  </div>
                ) : (
                  <select
                    value={editForm.deliveryMode}
                    onChange={(event) =>
                      setEditForm((form) => ({
                        ...form,
                        deliveryMode: event.target.value,
                        ...(event.target.value === "hybrid" &&
                        !HYBRID_SESSION_SLOTS.some((slot) => slot === form.sessionSlot)
                          ? { sessionSlot: HYBRID_SESSION_SLOTS[0], hybridOnlineSlot: HYBRID_SESSION_SLOTS[0] }
                          : {}),
                      }))
                    }
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  >
                    {(editModes.length ? editModes : (["physical", "hybrid"] as const)).map((mode) => (
                      <option key={mode} value={mode}>
                        {mode === "physical" ? "On campus only" : "On campus + live video (hybrid)"}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              {editMode === "hybrid" && (
                <p className="text-xs text-[var(--muted)]">
                  Online session: {editForm.hybridOnlineSlot
                    ? SLOT_DEFAULTS[editForm.hybridOnlineSlot as keyof typeof SLOT_DEFAULTS]?.label ?? editForm.hybridOnlineSlot
                    : "not set"}.
                  Changing the session above pairs both classes at that time.
                </p>
              )}
              <SchedulePreview
                branchId={editForm.branchId}
                level={editForm.level}
                sessionSlot={editForm.sessionSlot}
                classType={editForm.classType}
                registeredAt={data?.identity.registeredAt}
              />
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Status</span>
                <select
                  value={editForm.status}
                  onChange={(event) => setEditForm((form) => ({ ...form, status: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  {STUDENT_STATUSES.map((status) => (
                    <option key={status.value} value={status.value}>{status.label}</option>
                  ))}
                </select>
                <span className="block text-xs font-normal text-[var(--muted)]">
                  Paused keeps their place and their work, and shows a short notice on their portal until you set them back to Active.
                </span>
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Student type</span>
                <select
                  value={editForm.studentType}
                  onChange={(event) => setEditForm((form) => ({ ...form, studentType: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  <option value="">Automatic from enrolment history</option>
                  <option value="new">New</option>
                  <option value="returning">Returning</option>
                </select>
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Pathway</span>
                <select
                  value={editForm.pathway}
                  onChange={(event) => setEditForm((form) => ({ ...form, pathway: event.target.value }))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  {Array.from(new Set([...packageOptions, "Travel Package", editForm.pathway].filter(Boolean))).map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
                <span className="block text-xs font-normal text-[var(--muted)]">
                  Programme: {programmeLabel(editForm.pathway)}. Exam Preparatory is exam prep. Travel Package is the travel package. Everything else is language training.
                </span>
              </label>
            </div>

            {/* ---- Profile — see lib/student-profile.ts ------------------ */}
            <p className="mt-6 text-sm font-bold uppercase tracking-[0.16em] text-[var(--muted)]">Profile</p>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {(
                [
                  ["city", "City"],
                  ["stateRegion", "State / region"],
                  ["country", "Country"],
                  ["nationality", "Nationality"],
                  ["guardianName", "Guardian name"],
                  ["guardianPhone", "Guardian phone"],
                  ["emergencyName", "Emergency contact"],
                  ["emergencyPhone", "Emergency phone"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="space-y-2 text-sm">
                  <span className="font-semibold text-[var(--muted)]">{label}</span>
                  <input
                    value={editForm.profile[key]}
                    onChange={(event) =>
                      setEditForm((form) => ({ ...form, profile: { ...form.profile, [key]: event.target.value } }))
                    }
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  />
                </label>
              ))}
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Date of birth</span>
                <input
                  type="date"
                  value={editForm.profile.dateOfBirth}
                  onChange={(event) =>
                    setEditForm((form) => ({ ...form, profile: { ...form.profile, dateOfBirth: event.target.value } }))
                  }
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-semibold text-[var(--muted)]">Gender</span>
                <input
                  value={editForm.profile.gender}
                  onChange={(event) =>
                    setEditForm((form) => ({ ...form, profile: { ...form.profile, gender: event.target.value } }))
                  }
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </label>
            </div>

            {editError && <p className="mt-4 text-sm font-semibold text-[var(--danger)]">{editError}</p>}

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                disabled={editBusy}
                className="rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition hover:bg-[var(--surface-alt)] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void saveEdit()}
                disabled={editBusy}
                className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                {editBusy ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
