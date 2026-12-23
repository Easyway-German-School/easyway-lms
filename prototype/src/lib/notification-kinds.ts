/**
 * The vocabulary of notification kinds, on its own with no imports.
 *
 * WHY THIS IS A SEPARATE FILE. `KIND` used to live in notify.ts, which is fine
 * until something notify.ts depends on also needs to name a kind. The routing
 * layer does exactly that — it maps kind → channels → sender — so the import
 * graph became notify → notification-routing → mail-identity → notify, and a
 * cycle through a `const` object is not a warning, it is a crash: whichever
 * module evaluates second sees `KIND` as uninitialised and throws
 * "Cannot access 'KIND' before initialization" at import time.
 *
 * A leaf module with no imports of its own cannot participate in a cycle. Both
 * notify.ts and mail-identity.ts read the vocabulary from here instead of from
 * each other, and notify.ts re-exports it so every existing
 * `import { KIND } from "@/lib/notify"` keeps working untouched.
 */

export type Severity = "info" | "success" | "warning" | "critical";

/**
 * Well-known kinds. A kind is just a string — anything unrecognised still
 * delivers and renders, it simply falls back to the default icon — but the
 * ones the UI styles specially live here so a typo is a compile error.
 */
export const KIND = {
  studentRegistered: "student.registered",
  studentImported: "student.imported",
  paymentReceived: "payment.received",
  /** A tutor was matched to a student — the admin feed version fires immediately at signup; the student-facing one waits for tutor-reveal.ts to release it once payment clears. */
  tutorAssigned: "tutor.assigned",
  paymentFailed: "payment.failed",
  paymentPending: "payment.pending",
  gatewayError: "gateway.error",
  tuitionReminder: "tuition.reminder",
  examRegistered: "exam.registered",
  /** A mock / pretest sitting is coming up — sent to the class and the tutor. */
  examPretest: "exam.pretest",
  /**
   * Internal, to the tutor (and the office if it drags): a sitting has marks
   * in the gradebook but the results have not been released to students. The
   * nudge the auto-release flow falls back to. See src/lib/result-release.ts.
   */
  resultReleaseNudge: "result.release_nudge",
  levelAdvance: "level.advance",
  /** To the office: a student gave their details and asked to keep a seat in their next level. See src/lib/next-level-journey-server.ts. */
  nextLevelHeld: "next_level.held",
  materialPublished: "material.published",
  /**
   * To the tutor: the AI has finished reading an uploaded material and its
   * quests / study notes are waiting for a sign-off before students see them.
   * See src/lib/material-ai.ts.
   */
  questsToReview: "quests.to_review",
  /**
   * To the student: their tutor signed off the quests + written-up notes for a
   * material, so both are now live. See the quests review PATCH.
   */
  studyNotesReady: "study_notes.ready",
  assignmentDue: "assignment.due",
  /** A student handed in work. The tutor who set it is waiting to mark it. */
  assignmentSubmitted: "assignment.submitted",
  resultPublished: "result.published",
  certificateIssued: "certificate.issued",
  classStarting: "class.starting",
  /** The office switched a sitting or an attendance mode off, and this student was moved to another. See /api/admin/settings. */
  classSessionChanged: "class.session_changed",
  privateClassUpdated: "private_class.updated",
  attendanceMarked: "attendance.marked",
  lecturerMessage: "lecturer.message",
  leadCaptured: "lead.captured",
  /** To the rep: a lead just landed in their queue, auto-routed or handed to them by the Teamlead. See src/lib/growth/leads.ts's assignLead. */
  leadAssigned: "lead.assigned",
  /** Once a day, the first time a Growth Desk account opens the desk: queue size, unassigned count, or stale partners, depending on the job. See src/lib/growth/tasks.ts's sendDailyDigestIfNeeded. */
  growthDailyDigest: "growth.daily_digest",
  /** A partner (influencer/travel agent/other) asked for help from their own dashboard. See /api/admin/influencer's POST. */
  influencerHelpRequest: "influencer.help_request",
  /** A high/critical Mission Control incident appeared, escalated, or regressed. */
  missionControlIncident: "mission_control.incident",
  /** Someone actually shared their EasyWay Rewind card — the campaign's own virality signal. See /api/rewind/track. */
  rewindShared: "rewind.shared",
  /** The year-end push telling everyone their Rewind card is ready. */
  rewindHoliday: "rewind.holiday_campaign",
  /** A second, different nudge for whoever has a card but hasn't shared it yet. */
  rewindShareNudge: "rewind.share_nudge_campaign",
  /** Mission Control's auto-heal: this student's screen stopped checking in while stale; a nudge to reopen the app. See src/lib/auto-heal.ts. */
  portalResync: "portal.resync",
  /** A student asked the office for help, or wrote back on a thread. */
  supportTicket: "support.ticket",
  /** The office answered. This is the one the student is waiting on. */
  supportReply: "support.reply",
  /** A student submitted a refund request, acknowledging the policy first. */
  refundRequested: "refund.requested",
  /** The office approved, rejected, or paid out a refund request. */
  refundDecided: "refund.decided",
  announcement: "announcement",
  /**
   * The exam-registration campaign nudge (currently ÖSD October 2026) — the
   * 3×/week "register now" reminder to students who have not marked themselves
   * registered. Namespaced under `announcement.` on purpose: the dashboard
   * Announcements card and the bell both key off `startsWith("announcement")`,
   * so it surfaces there with no extra routing. See src/lib/exam-campaign-reminders.ts.
   */
  examCampaign: "announcement.exam",
  /** Somebody started a game in the room's chat — see /api/community/messages. */
  gameInvite: "game.invite",
  /** A classmate reposted an assignment into class chat and tagged you by name because you couldn't see it yourself — see /api/community/share-assignment. */
  assignmentShared: "assignment.shared",
  /** A class recording uploaded but the bucket won't serve it back — admins need to know before a student does. */
  recordingFailed: "recording.failed",
  /** One or more of a tutor's students look like they're drifting away — see src/lib/student-risk.ts. */
  studentAtRisk: "student.at_risk",
  /** A student's day-streak lapses at midnight if they do nothing today — see src/lib/streak-reminders.ts. */
  streakAtRisk: "streak.at_risk",
  /** The transcript + AI notes for a class recording finished generating — see src/lib/class-transcription.ts. */
  classNotesReady: "class.notes_ready",
  /** One-time Becca notice that new hybrid placements pair both attendance modes at the same session time. */
  hybridSessionPolicy: "hybrid.session_policy",
  /** "How was that class?" — sent to everyone who was in a class when its tutor ends it. See src/lib/live-feedback.ts. */
  liveFeedbackAsk: "live_class.feedback_ask",
  /** A class recording is within ~2 days of leaving the student's shelf — download it in the app first. See src/lib/recording-expiry-nudge.ts. */
  recordingExpiring: "recording.expiring",
  /** Becca couldn't write up notes for a tutor's uploaded material — the tutor can retry. See src/lib/material-ai.ts. */
  studyNotesFailed: "study_notes.failed",
  /** A student still has no profile photo — Becca nudges them, at most once a week. See src/lib/profile-photo-nudge.ts. */
  profilePhotoMissing: "profile.photo_missing",
  /** A student has no branch set — Becca asks them to place themselves, at most once a week. See src/lib/branch-nudge.ts. */
  profileBranchMissing: "profile.branch_missing",
  /** An off-form student (office-added / imported) still has admission gaps — Becca asks for the important few, at most once a week. See src/lib/profile-details-nudge.ts. */
  profileDetailsMissing: "profile.details_missing",
  /** A student's portal just unlocked and there is work waiting for them — sent once ever. See src/lib/assignment-availability-nudge.ts. */
  assignmentsAvailable: "assignments.available",
  /** A tutor has office-uploaded materials matching their class sitting in the shelf, waiting to be pushed to their students. Becca nudges weekly. See src/lib/material-send-nudge.ts. */
  materialsWaitingToSend: "materials.waiting_to_send",
  /**
   * Campus — somebody waved at you, challenged you to a Wortduell, took your
   * challenge, or a duel you were waiting on finished. PHONE-FIRST on purpose:
   * these are about right now, which is the one thing email is slowest at, so
   * they are not in EMAILS_BY_DEFAULT (mail-identity.ts) and notify callers
   * pass `email: false` so a settings change can never turn them into mail.
   * Rules for when they may buzz a phone live in lib/campus-notify-policy.ts.
   */
  campusWave: "campus.wave",
  campusChallenge: "campus.challenge",
  campusAccepted: "campus.accepted",
  campusDuelResult: "campus.duel_result",
  /** Becca asking a student to confirm a held "keep my seat" batch that looks implausibly far out, or telling the office what they answered. See src/lib/seat-batch-confirm.ts. */
  seatBatchConfirm: "seat.batch_confirm",
  /** One-time Becca announcement that the Travel Package Visa & Interview Prep guide is live. See src/lib/travel-package-prep-notice.ts. */
  travelPackagePrepReady: "travel_package.prep_ready",
  /** A split cohort's set just reached capacity — to the office, so they know a second tutor/group may be needed. See src/lib/batch-splitting-server.ts and the signup route. */
  cohortSetFull: "cohort.set_full",
  general: "general",
} as const;

export type NotificationKind = (typeof KIND)[keyof typeof KIND];
