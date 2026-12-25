/**
 * Starting, finishing and rescuing class recordings.
 *
 * The pure decisions — encoding, object keys, tiering — live in `recording.ts`.
 * This is the part that talks to LiveKit and the database.
 *
 * THE ORDER OF EVENTS, because it is not the obvious one:
 *
 *   1. A tutor opens the classroom. `/api/live/session` calls
 *      `ensureRecordingStarted()`, which is idempotent — students opening the
 *      same room, and the tutor reloading, must not start a second capture.
 *   2. The class happens. Nothing here runs.
 *   3. The room empties. LiveKit stops the egress on its own.
 *   4. Minutes later the file finishes encoding and uploading, and a webhook
 *      arrives. `finaliseRecording()` writes the library row.
 *   5. If that webhook never arrives — and in development it never does, since
 *      LiveKit cannot reach a laptop — `reconcileRecordings()` picks it up by
 *      asking LiveKit directly. The webhook is the fast path, not the only one.
 *
 * Nothing here is allowed to break a class. Every entry point swallows its own
 * errors: a failed recording is a bad afternoon, a classroom that will not open
 * because the recorder threw is a catastrophe.
 */

import { EgressStatus } from "livekit-server-sdk";
import { prisma } from "@/lib/prisma";
import { notifyInBackground, KIND } from "@/lib/notify";
import { createRecordingThumbnail } from "@/lib/recording-thumbnail";
import { classDayBounds, heldParts, otherPartsOf, otherPartsSeconds, type PartRow } from "@/lib/class-parts";
import { schedulerHint } from "@/lib/recorder-control";
import { decideFallback, fallbackPolicy, liveKitMinutes, monthStartUtc, type FallbackDecision } from "@/lib/recording-fallback";
import { isTooShortToKeep, studentExpiryFrom } from "@/lib/retention";
import { batchOfRoomName, studentSeesBatch } from "@/lib/class-batch";
import {
  AUDIO_ENCODING,
  CLASS_ENCODING,
  buildFileOutput,
  egressClient,
  egressTemplateBaseUrl,
  recordingConfigured,
  recordingObjectKey,
  recordingPublicUrl,
  recordingStorage,
  recordingVariant,
  verifyRecordingObject,
} from "@/lib/recording";
import {
  getRecorderJob,
  isRecorderEgressId,
  jobIdFromEgressId,
  jobViewToCallback,
  callbackToEgress,
  newRecorderJobId,
  recorderEgressId,
  recorderFleetMode,
  recorderSelected,
  recordingBackend,
  startRecorderJob,
  stopRecorderJob,
} from "@/lib/recorder";

export type StartRecordingInput = {
  roomName: string;
  tenantId?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  level?: string | null;
  sessionSlot?: string | null;
  startedByUserId?: string | null;
  /**
   * Set only for a private one-to-one capture. See the module comment on
   * `ClassRecording.privateClassId` in schema.prisma for why this is what
   * scopes visibility instead of `level`/`branchId` — those two stay set
   * (the room and object key still live under the student's own level
   * folder) but are never used to broadcast a private recording the way a
   * cohort one is.
   */
  privateClassId?: string | null;
};

/**
 * Start capturing this room, unless it is already being captured.
 *
 * Returns the egress id, or null when recording is switched off or already
 * running. Never throws.
 */
export async function ensureRecordingStarted(input: StartRecordingInput): Promise<string | null> {
  try {
    const storage = recordingStorage();
    const client = egressClient();
    if (!storage || !client) return null;

    // The database is the lock. Two tutors opening the same room in the same
    // second is rare enough that a race would only cost a duplicate file, and
    // the reconciler tidies those; a distributed lock here would be more
    // machinery than the problem deserves.
    const active = await prisma.classRecording.findFirst({
      where: { roomName: input.roomName, status: "active" },
      select: { egressId: true },
    });
    if (active) return active.egressId;

    // Denormalised onto the row now, same as branchId/level/sessionSlot, so a
    // student named onto this tutor can be matched to the recording later
    // even if their own branch/level/sitting never lined up with this room.
    const startedByLecturer = input.startedByUserId
      ? await prisma.lecturer.findUnique({ where: { userId: input.startedByUserId }, select: { id: true } })
      : null;

    const attempt =
      (await prisma.classRecording.count({
        where: { roomName: input.roomName, startedAt: { gte: startOfToday() } },
      })) + 1;

    const objectKey = recordingObjectKey({
      branchName: input.branchName,
      level: input.level,
      roomName: input.roomName,
      attempt,
    });

    // A capture that LiveKit still has running but we lost the row for — a
    // restarted dev server, say. Adopt it rather than starting a second one.
    // `objectKey` is a best guess here (LiveKit's own fileResults is the real
    // answer once it finishes), but a guess beats leaving it null: a null
    // objectKey is invisible to `reconcileRecordings`, so a room that never
    // sends its webhook would sit "active" forever — and the spend estimate
    // below counts every "active" row as still running every time it is read.
    const live = await client.listEgress({ roomName: input.roomName, active: true });
    if (live.length > 0) {
      const adopted = live[0];
      await prisma.classRecording.upsert({
        where: { egressId: adopted.egressId },
        create: {
          egressId: adopted.egressId,
          roomName: input.roomName,
          branchId: input.branchId ?? null,
          level: input.level ?? null,
          sessionSlot: input.sessionSlot ?? null,
          startedByUserId: input.startedByUserId ?? null,
          lecturerId: startedByLecturer?.id ?? null,
          privateClassId: input.privateClassId ?? null,
          status: "active",
          objectKey,
        },
        update: {},
      });
      return adopted.egressId;
    }

    /**
     * OUR OWN RECORDER, when switched on (`RECORDING_BACKEND`, see lib/recorder.ts).
     * It films the class from a machine we run, so there is no LiveKit Egress
     * bill. If it is down or full, `recorder` mode falls through to LiveKit
     * Egress below — a class must never go unrecorded because a new service
     * hiccuped. `recorder-only` (deliberate, no LiveKit egress spend) does not.
     * With the flag unset this whole block is skipped: today's behaviour.
     */
    console.info("[recording] starting", { room: input.roomName, backend: recordingBackend(), fleet: recorderFleetMode(), usesOurRecorder: recorderSelected() });
    if (recorderSelected()) {
      const viaRecorder = await startViaRecorder(input, objectKey);
      if (viaRecorder) return viaRecorder;
      // Our recorder could not take this class. Paying LiveKit is allowed only by the fallback policy
      // (patient, capped, optional: see recording-fallback.ts) and is always announced to the admins.
      const verdict = await fallbackVerdict(input);
      if (!verdict.allow) {
        await announceNotRecorded(input, verdict);
        return null; // the tutor's page asks again in ~45 s, so "waiting" simply tries again
      }
      console.warn("Recorder unavailable for", input.roomName, "— falling back to LiveKit Egress");
      await announceFallback(input);
    } else if (recordingBackend() === "recorder-only") {
      // recorder-only must mean "LiveKit is NEVER paid for this", full stop — not merely "usually not", which is
      // all the branch above guarantees. `recorderSelected()` can read false for reasons that have nothing to do
      // with the office's choice (RECORDER_FLEET unset, a malformed RECORDER_SHARED_SECRET, a bad RECORDER_URL),
      // and without this guard that silently fell through to the code below and paid LiveKit for every class —
      // which is exactly what ran up ~$59 of LiveKit Egress over 2026-12-01 to 12-03 before anyone noticed.
      console.error("recorder-only is set but our recorder was not selected — refusing to fall back to LiveKit for", input.roomName);
      await announceNotRecorded(input, { allow: false, reason: "policy-never", detail: "our recorder is not configured correctly (RECORDER_FLEET/RECORDER_SHARED_SECRET/RECORDER_URL) and LiveKit recording is switched off" });
      return null;
    }

    const variant = recordingVariant();
    // The custom template (src/app/live/egress-template) only ever matters for
    // video — an audio-only capture has no layout to render. `customBaseUrl`
    // is null wherever a public app URL isn't configured (local dev), which
    // falls back to the built-in `layout: "speaker"` rather than pointing
    // LiveKit's cloud egress at an unreachable localhost.
    const templateUrl = variant === "video" ? egressTemplateBaseUrl() : null;
    const info = await client.startRoomCompositeEgress(
      input.roomName,
      { file: buildFileOutput(objectKey, storage) },
      {
        // Fallback only: built-in "speaker" keeps whoever is talking large and
        // everyone else small. The custom template above is preferred — it
        // understands screen-share and the tutor's own "give the floor"
        // control, which "speaker" has no way to know about.
        layout: templateUrl ? undefined : "speaker",
        customBaseUrl: templateUrl ?? undefined,
        audioOnly: variant === "audio",
        encodingOptions: variant === "audio" ? AUDIO_ENCODING : CLASS_ENCODING,
      },
    );

    await prisma.classRecording.create({
      data: {
        egressId: info.egressId,
        roomName: input.roomName,
        tenantId: input.tenantId ?? null,
        branchId: input.branchId ?? null,
        level: input.level ?? null,
        sessionSlot: input.sessionSlot ?? null,
        startedByUserId: input.startedByUserId ?? null,
        lecturerId: startedByLecturer?.id ?? null,
        privateClassId: input.privateClassId ?? null,
        status: "active",
        variant,
        objectKey,
      },
    });

    return info.egressId;
  } catch (error) {
    // Deliberately swallowed — see the module comment. A class must open.
    console.error("Could not start class recording:", error);
    return null;
  }
}

/** May this class be recorded by LiveKit (paid) now? See recording-fallback.ts for the policy. */
async function fallbackVerdict(input: StartRecordingInput): Promise<FallbackDecision> {
  const policy = fallbackPolicy();
  if (policy.mode === "immediate" && policy.monthlyCapMinutes === null) return { allow: true }; // the original behaviour: no extra queries
  const now = new Date();
  const [session, rows] = await Promise.all([
    policy.mode === "delayed"
      ? prisma.liveClassSession.findFirst({ where: { roomName: input.roomName, endedAt: null }, orderBy: { startedAt: "desc" }, select: { startedAt: true } })
      : Promise.resolve(null),
    policy.monthlyCapMinutes === null
      ? Promise.resolve([])
      : prisma.classRecording.findMany({
          where: { NOT: { egressId: { startsWith: "rec_" } }, startedAt: { gte: monthStartUtc(now) } },
          select: { durationSeconds: true, startedAt: true, status: true },
        }),
  ]);
  return decideFallback({
    policy,
    classLiveMinutes: session ? (now.getTime() - session.startedAt.getTime()) / 60_000 : null,
    liveKitMinutesThisMonth: liveKitMinutes(rows, now),
  });
}

const dayKey = () => new Date().toISOString().slice(0, 10);

/** LiveKit is about to be paid for this class: tell the admins, once per class per day. */
async function announceFallback(input: StartRecordingInput): Promise<void> {
  const why = await schedulerHint();
  notifyInBackground({
    to: { audience: "admin", capability: "materials" },
    kind: KIND.recordingFailed,
    severity: "warning",
    title: "A class is being recorded by LiveKit (this costs money)",
    message: `Our own recorder could not take ${input.level ? input.level.toUpperCase() + " " : ""}${input.sessionSlot ?? ""} class, so LiveKit is recording it instead. If this keeps happening, check the recorder status page. ${why}`.replace(/\s+/g, " ").trim(),
    link: "/admin/recorder",
    dedupeKey: `recording-fallback:${input.roomName}:${dayKey()}`,
  });
}

/** A class is running with NO recording and the policy says LiveKit may not step in: tell the admins (not while merely waiting). */
async function announceNotRecorded(input: StartRecordingInput, verdict: Extract<FallbackDecision, { allow: false }>): Promise<void> {
  if (verdict.reason === "waiting") return;
  const why = await schedulerHint();
  notifyInBackground({
    to: { audience: "admin", capability: "materials" },
    kind: KIND.recordingFailed,
    severity: "critical",
    title: verdict.reason === "budget" ? "LiveKit recording budget used up: classes are not being recorded" : "A class is running without a recording",
    message: `Our own recorder could not take this class and ${verdict.detail}. It will not be recorded unless a recorder server becomes available. ${why}`.trim(),
    link: "/admin/recorder",
    dedupeKey: `recording-none:${input.roomName}:${dayKey()}`,
  });
}

/**
 * Start the capture on our own recorder and record it in the same table.
 *
 * The id stored is the one the RECORDER returns, not the one proposed: asked to
 * film a room it is already filming, it answers with the existing job. The
 * upsert on that id is what keeps two near-simultaneous starts to one row.
 */
async function startViaRecorder(input: StartRecordingInput, objectKey: string): Promise<string | null> {
  const started = await startRecorderJob({ roomName: input.roomName, objectKey, jobId: newRecorderJobId() });
  if (!started.ok) {
    console.error("Recorder did not start", { room: input.roomName, reason: started.reason, detail: started.detail });
    return null;
  }
  const egressId = recorderEgressId(started.jobId);
  await prisma.classRecording.upsert({
    where: { egressId },
    create: {
      egressId,
      roomName: input.roomName,
      tenantId: input.tenantId ?? null,
      branchId: input.branchId ?? null,
      level: input.level ?? null,
      sessionSlot: input.sessionSlot ?? null,
      startedByUserId: input.startedByUserId ?? null,
      privateClassId: input.privateClassId ?? null,
      status: "active",
      variant: "video",
      objectKey,
    },
    update: {},
  });
  return egressId;
}

// LiveKit Cloud hard-caps a single Room Composite Egress at 180 minutes and
// simply stops it — status `LIMIT_REACHED`, no warning, no replacement. A
// class that runs long (and some do) loses its tail silently: the room stays
// open, the recording does not. Restarting a good margin before the wall
// turns a marathon class into two files on the shelf instead of one file
// missing its last twenty minutes.
const EGRESS_RESTART_AFTER_MINUTES = 170;

/**
 * Swap a capture nearing LiveKit's duration cap for a fresh one, before
 * LiveKit pulls the plug on its own.
 *
 * Called from the tutor's heartbeat (every ~45s while a class is live — see
 * `/api/live/presence`), so a recording crossing the threshold is caught
 * within one heartbeat interval, not once a day on the reconcile cron.
 *
 * No-ops instantly for the overwhelming majority of heartbeats (classes that
 * are nowhere near three hours old) — one indexed query, nothing else.
 */
export async function restartRecordingIfNearingLimit(input: StartRecordingInput): Promise<void> {
  try {
    const client = egressClient();
    if (!client) return;

    const active = await prisma.classRecording.findFirst({
      where: { roomName: input.roomName, status: "active" },
      select: { id: true, egressId: true, startedAt: true },
    });
    if (!active) return;
    // The 180-minute wall is LiveKit Cloud's. Our recorder has its own, longer
    // cap (MAX_JOB_MINUTES) and ends cleanly; swapping it here would be wrong.
    if (isRecorderEgressId(active.egressId)) return;

    const ageMinutes = (Date.now() - active.startedAt.getTime()) / 60_000;
    if (ageMinutes < EGRESS_RESTART_AFTER_MINUTES) return;

    // Move this row out of "active" FIRST. `ensureRecordingStarted`'s own
    // idempotency check looks for a row still marked "active" on this room —
    // left alone it would see this one and refuse to start the replacement.
    // The webhook and `reconcileRecordings` both find this row by `egressId`
    // regardless of `status`, so flipping it here does not affect it getting
    // finalised into its own Material entry once LiveKit's upload lands.
    await prisma.classRecording.update({ where: { id: active.id }, data: { status: "restarting" } });
    await client.stopEgress(active.egressId).catch((error) => {
      console.error(`Could not stop egress ${active.egressId} ahead of the LiveKit duration cap:`, error);
    });

    await ensureRecordingStarted(input);
  } catch (error) {
    console.error("Could not restart a long-running recording:", error);
  }
}

/** Stop a capture early. Used when a tutor ends a class deliberately. */
export async function stopRecordingForRoom(roomName: string): Promise<boolean> {
  try {
    const client = egressClient();
    if (!client) return false;
    const active = await prisma.classRecording.findFirst({
      where: { roomName, status: "active" },
      select: { egressId: true },
    });
    if (!active) return false;
    if (isRecorderEgressId(active.egressId)) return await stopRecorderJob(jobIdFromEgressId(active.egressId));
    await client.stopEgress(active.egressId);
    return true;
  } catch (error) {
    console.error("Could not stop class recording:", error);
    return false;
  }
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

const SLOT_LABEL: Record<string, string> = {
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
};

/** "A1 · Morning class · 2 August", or "A2 · Private class · 2 August" — what a student scanning the shelf reads. */
function recordingTitle(input: {
  level?: string | null;
  sessionSlot?: string | null;
  at: Date;
  isPrivate?: boolean;
  part?: number | null;
}): string {
  const level = (input.level || "Class").toUpperCase();
  const slot = input.isPrivate ? "Private" : (SLOT_LABEL[String(input.sessionSlot || "")] ?? null);
  const date = input.at.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const base = slot ? `${level} · ${slot} class · ${date}` : `${level} · ${date}`;
  // A class restarted by `restartRecordingIfNearingLimit` (past LiveKit's 3h
  // cap) or retried after a crash produces a SECOND file for the same room on
  // the same day. Without this, two unrelated-looking rows show up on a
  // student's shelf with the identical title — this is what tells them
  // they're looking at one long class in two parts, not a duplicate.
  return input.part && input.part > 1 ? `${base} (Part ${input.part})` : base;
}

/** The `-2`, `-3`, … `recordingObjectKey` appends past a room's first take of the day. */
function partFromObjectKey(objectKey: string): number | null {
  const match = /-(\d+)\.mp4$/.exec(objectKey);
  return match ? Number(match[1]) : null;
}

/**
 * A capture has finished. Write it into the library.
 *
 * Idempotent on `egressId`, because the webhook and the reconciler will
 * routinely both deliver the same completed egress and neither knows about the
 * other. A class appearing twice on the shelf is exactly the kind of small
 * ugliness nobody ever gets round to fixing.
 */
export async function finaliseRecording(egress: {
  egressId: string;
  status?: EgressStatus;
  error?: string;
  fileResults?: Array<{ filename?: string; duration?: bigint | number; size?: bigint | number; location?: string }>;
}): Promise<"created" | "already" | "failed" | "unknown"> {
  try {
    const row =
      (await prisma.classRecording.findUnique({ where: { egressId: egress.egressId } })) ??
      (egress.fileResults?.[0]?.filename
        ? await prisma.classRecording.findFirst({ where: { objectKey: egress.fileResults[0]!.filename } })
        : null);
    if (!row) return "unknown";
    if (row.materialId) return "already";

    /**
     * `EGRESS_LIMIT_REACHED` belongs here, not on the success path below.
     *
     * LiveKit reports it as its own status, separate from COMPLETE — it means
     * the egress was force-stopped at LiveKit's own duration cap rather than
     * closed normally, and a forced stop is not a graceful one: the MP4
     * trailer (the index a player needs to seek or even start playing) is
     * written on a clean close, and there is no guarantee LiveKit gets to
     * write it when it is the one pulling the plug. Treating this as success
     * — which this code used to do, because the status check below only
     * knew about FAILED and ABORTED — is how a forcibly-capped recording
     * became a Material row pointing at a file that plays back blank. Now
     * that `restartRecordingIfNearingLimit` stops recordings gracefully well
     * before the cap (see its module comment), this status should be rare;
     * when it does happen anyway, the honest outcome is "no usable
     * recording", the same as any other failure.
     */
    const failed =
      egress.status === EgressStatus.EGRESS_FAILED ||
      egress.status === EgressStatus.EGRESS_ABORTED ||
      egress.status === EgressStatus.EGRESS_LIMIT_REACHED;
    if (failed) {
      const error =
        egress.error ||
        (egress.status === EgressStatus.EGRESS_LIMIT_REACHED
          ? "LiveKit force-stopped this recording at its own duration cap — the file it produced is not reliably playable."
          : "Egress did not complete");
      await prisma.classRecording.update({
        where: { id: row.id },
        data: {
          status: egress.status === EgressStatus.EGRESS_ABORTED ? "aborted" : "failed",
          endedAt: new Date(),
          error,
        },
      });
      // Silence here is exactly how today's blank clip reached a student's
      // shelf unnoticed. A failure nobody hears about is worse than no
      // recording at all, because the admin only finds out from a complaint.
      notifyInBackground({
        to: { audience: "admin", capability: "materials" },
        kind: KIND.recordingFailed,
        severity: "critical",
        title: "A class recording failed",
        message: `${recordingTitle({ level: row.level, sessionSlot: row.sessionSlot, at: row.startedAt, part: partFromObjectKey(row.objectKey ?? "") })}: ${error}`,
        link: "/admin/materials",
        dedupeKey: `recording-failed:${row.egressId}`,
      });
      return "failed";
    }

    const result = egress.fileResults?.[0];
    const objectKey = result?.filename || row.objectKey;
    if (!objectKey) return "unknown";
    const part = partFromObjectKey(objectKey);

    // LiveKit saying the upload finished is not the same as this app being
    // able to read it back — see the comment on `verifyRecordingObject`. A
    // Backblaze/R2 outage, an exhausted download quota or a rotated key all
    // answer LiveKit's own upload just fine and only show up here, on the
    // read side. Catching it now means a "failed" row and an admin ping,
    // instead of a Material row that looks ready and 404s the first time a
    // student presses play.
    const verified = await verifyRecordingObject(objectKey);
    if (!verified.ok) {
      await prisma.classRecording.update({
        where: { id: row.id },
        data: { status: "failed", endedAt: new Date(), objectKey, error: verified.reason },
      });
      notifyInBackground({
        to: { audience: "admin", capability: "materials" },
        kind: KIND.recordingFailed,
        severity: "critical",
        title: "A class recording uploaded but can't be read back",
        message: `${recordingTitle({ level: row.level, sessionSlot: row.sessionSlot, at: row.startedAt, part })}: ${verified.reason}`,
        link: "/admin/materials",
        dedupeKey: `recording-verify-failed:${row.egressId}`,
      });
      return "failed";
    }

    // LiveKit reports duration in nanoseconds, as a bigint.
    const durationSeconds = result?.duration ? Math.round(Number(result.duration) / 1_000_000_000) : null;
    const sizeBytes = result?.size ? Number(result.size) : null;
    const fileUrl = recordingPublicUrl(objectKey);
    const recordedAt = row.startedAt;
    const isPrivate = Boolean(row.privateClassId);

    /**
     * A too-short GROUP recording never becomes a Material row — nobody sees
     * it, nobody is notified, and no thumbnail is wasted generating one. See
     * RETENTION.minWorthKeepingSeconds.
     *
     * It is HELD, not deleted here: the object stays in the bucket and the
     * row stays "completed" with no materialId, which is what marks it as a
     * short recording pending purge (see planShortRecordingPurge). Only
     * `short-recording-purge` in the daily cron actually deletes it, and
     * only once RETENTION.shortRecordingGraceHours has passed — a class that
     * genuinely ran close to 40 minutes, or one a dropped connection cut
     * short, gets a window to be noticed before its tape is gone for good —
     * an admin can preview and delete it from Materials > Activity too, but
     * not before that same window has passed.
     */
    /**
     * "Too short" is judged on the WHOLE CLASS, not this one file. A crash or restart cuts a
     * class into parts (`…-2.mp4`), and a 25-minute tail after a crash is the end of a real
     * lesson, not a false start. See class-parts.ts for the flaw this closes.
     */
    const otherParts = isPrivate ? [] : await loadOtherParts(row);
    if (isTooShortToKeep(durationSeconds, isPrivate, otherPartsSeconds(otherParts))) {
      await prisma.classRecording.update({
        where: { id: row.id },
        data: {
          status: "completed",
          endedAt: new Date(),
          objectKey,
          fileUrl,
          durationSeconds,
          sizeBytes,
        },
      });
      return "created";
    }

    let thumbnailPath: string | null = null;
    try {
      thumbnailPath = await createRecordingThumbnail({
        objectKey,
        title: recordingTitle({ level: row.level, sessionSlot: row.sessionSlot, at: recordedAt, isPrivate, part }),
        level: row.level,
        recordedAt,
      });
    } catch (thumbnailError) {
      console.error(`Could not create thumbnail for recording ${row.egressId}:`, thumbnailError);
    }

    const material = await prisma.material.create({
      data: {
        title: recordingTitle({ level: row.level, sessionSlot: row.sessionSlot, at: recordedAt, isPrivate, part }),
        description: isPrivate ? "Recorded automatically from your private class." : "Recorded automatically from the live class.",
        filePath: fileUrl,
        fileName: objectKey.split("/").pop() || "class.mp4",
        fileType: "video/mp4",
        fileSize: sizeBytes ?? 0,
        // The whole point: it lands on the "class recordings" shelf, not among
        // the tutor's prepared lesson videos.
        kind: "recording",
        // A private recording gets NO level. `/api/student/videos` matches on
        // level OR the material's own `privateClasses` relation (set just
        // below) — leaving level set here would put a private lesson on
        // every other student's shelf at the same level, which is exactly
        // the leak this whole private-capture feature must not create.
        level: isPrivate ? null : row.level,
        // THE BATCH THE CLASS WAS FOR. September and October of one sitting are
        // separate classes, so the October class's tape is not on the September
        // students' shelf. Read off the room name; null = no batch restriction.
        batch: isPrivate ? null : batchOfRoomName(row.roomName) || null,
        durationSeconds,
        thumbnailPath,
        recordedAt,
      },
    });

    await prisma.classRecording.update({
      where: { id: row.id },
      data: {
        status: "completed",
        endedAt: new Date(),
        objectKey,
        fileUrl,
        durationSeconds,
        sizeBytes,
        materialId: material.id,
        // 14 days on the student's shelf, then the video drops off for them
        // (the tutor and admin keep it forever). See src/lib/retention.ts.
        studentExpiresAt: studentExpiryFrom(recordedAt),
      },
    });

    if (isPrivate && row.privateClassId) {
      // The relation `/api/student/videos` actually reads to grant this one
      // student access — see the module comment on `level` above.
      await prisma.privateClass.update({
        where: { id: row.privateClassId },
        data: { materialId: material.id },
      });
    }

    if (isPrivate && row.privateClassId) {
      const booking = await prisma.privateClass.findUnique({
        where: { id: row.privateClassId },
        select: { student: { select: { userId: true } } },
      });
      if (booking?.student.userId) {
        notifyInBackground({
          to: { userIds: [booking.student.userId] },
          kind: KIND.materialPublished,
          title: "Your private class recording is ready",
          message: `${material.title} is now on your Watch shelf.`,
          link: `/materials/watch/${material.id}`,
          dedupeKey: `recording:${row.egressId}`,
        });
      }
    } else if (row.level) {
      // Tell the cohort whose class it was, and only them. A student who
      // missed Tuesday should not have to go looking.
      notifyInBackground({
        to: {
          students: {
            branchId: row.branchId,
            level: row.level,
            sessionSlot: row.sessionSlot,
            // Only the batch whose class it was.
            batch: batchOfRoomName(row.roomName) || null,
          },
        },
        kind: KIND.materialPublished,
        title: "Your class recording is ready",
        message: `${material.title} is now on the Watch shelf in Materials.`,
        link: `/materials/watch/${material.id}`,
        dedupeKey: `recording:${row.egressId}`,
      });

      // The same by-name gap the live-join popup had (see the big comment on
      // `liveSessionForStudent` in live-presence.ts): a student named onto this
      // tutor (`Student.tutorId` / co-tutors) whose own branch/level/sitting
      // never lined up with the room the class ran in is invisible to the
      // cohort broadcast above. They sat the class the same way everyone else
      // did, so they get told the recording is ready the same way — shares the
      // same dedupe key, so a student the cohort broadcast ALSO reached is not
      // told twice. `row.lecturerId` is null on recordings captured before it
      // existed, so this is simply a no-op for those.
      if (row.lecturerId) {
        const batch = batchOfRoomName(row.roomName) || null;
        const named = await prisma.student.findMany({
          where: {
            deletedAt: null,
            OR: [{ tutorId: row.lecturerId }, { coTutors: { some: { lecturerId: row.lecturerId } } }],
          },
          select: { id: true, admission: true },
        });
        const inBatch = batch
          ? named.filter((student) => studentSeesBatch(batch, student.admission))
          : named;
        if (inBatch.length) {
          notifyInBackground({
            to: { studentIds: inBatch.map((student) => student.id) },
            kind: KIND.materialPublished,
            title: "Your class recording is ready",
            message: `${material.title} is now on the Watch shelf in Materials.`,
            link: `/materials/watch/${material.id}`,
            dedupeKey: `recording:${row.egressId}`,
          });
        }
      }
    }

    // This part proved the class was real: any EARLIER part of it that was held as "too short"
    // (a first part before a crash, say) belongs on the shelf too. Never allowed to fail this one.
    await rescueHeldParts(heldParts(otherParts));

    return "created";
  } catch (error) {
    console.error("Could not finalise class recording:", error);
    return "unknown";
  }
}

/** The other recorded parts of the same class (same room, same day), for judging the class as a whole. */
async function loadOtherParts(row: { id: string; roomName: string; startedAt: Date }): Promise<PartRow[]> {
  const { from, to } = classDayBounds(row.startedAt);
  const rows = await prisma.classRecording.findMany({
    where: { roomName: row.roomName, id: { not: row.id }, startedAt: { gte: from, lt: to } },
    select: {
      id: true, roomName: true, startedAt: true, status: true, durationSeconds: true, sizeBytes: true,
      materialId: true, objectKey: true, privateClassId: true, egressId: true,
    },
  });
  return otherPartsOf(row, rows);
}

/**
 * Publish parts of a class that were held as "too short" but are now known to belong to a real
 * class. Each goes back through `finaliseRecording` (which verifies the file, makes the thumbnail,
 * writes the shelf entry and notifies the cohort) with the duration and size it already had; the
 * class-wide total now clears the bar. Terminates because every success sets `materialId`.
 */
async function rescueHeldParts(parts: PartRow[]): Promise<void> {
  for (const part of parts) {
    if (!part.egressId || !part.objectKey) continue;
    try {
      await finaliseRecording({
        egressId: part.egressId,
        status: EgressStatus.EGRESS_COMPLETE,
        fileResults: [{
          filename: part.objectKey,
          duration: BigInt(Math.round(part.durationSeconds ?? 0)) * BigInt(1_000_000_000),
          size: BigInt(part.sizeBytes ?? 0),
        }],
      });
    } catch (error) {
      console.error(`Could not rescue held recording part ${part.egressId}:`, error);
    }
  }
}

/**
 * Catch anything the webhook missed.
 *
 * Webhooks cannot reach a development laptop, and in production they can still
 * be lost to a deploy landing at the wrong moment. This asks LiveKit what
 * actually happened to every capture we still think is running, which makes the
 * webhook an optimisation rather than a dependency.
 */
/**
 * The webhook is the fast path. This is what stops a lost one costing a day.
 *
 * `reconcileRecordings` is driven by the daily cron, which is the right cadence
 * for tidying up and completely the wrong one for a student who has just sat
 * through a class and wants to rewatch the bit they missed. A capture finishes
 * encoding a few minutes after the room empties, so the moment that actually
 * matters is somebody opening the Watch shelf — and at that moment we can
 * simply go and ask.
 *
 * Throttled to one pass a minute per server instance, because the shelf is
 * opened by every student in the cohort at roughly the same time and none of
 * them need their own round trip to LiveKit. It only ever looks at captures
 * still marked active, so on the overwhelmingly common path it is a single
 * indexed query that returns nothing.
 *
 * Never awaited by a page, and never allowed to throw: the shelf must render
 * whether or not LiveKit is reachable.
 */
const RECONCILE_THROTTLE_MS = 60_000;
let lastReconcileAt = 0;

export function reconcileRecordingsSoon(): void {
  const now = Date.now();
  if (now - lastReconcileAt < RECONCILE_THROTTLE_MS) return;
  lastReconcileAt = now;
  void reconcileRecordings().catch((error) => {
    console.error("Opportunistic recording reconcile failed:", error);
  });
}

// A capture LiveKit has forgotten about (garbage-collected on its side, or
// the egress id is simply wrong) is never going to answer `listEgress`. Left
// alone that row sits "active" forever — nobody's fault, just nothing left to
// ask. Past this age with no answer, it is dead and should say so.
const STUCK_ACTIVE_HOURS = 6;

/**
 * The recorder's callback (`/api/recorder/callback`) is the fast path. If it was
 * lost — a deploy landing at the wrong moment — the recorder still remembers the
 * job, so ask it. Returns true when the row reached a final state.
 */
async function reconcileRecorderRecording(egressId: string, startedAt: Date, staleBefore: number): Promise<boolean> {
  const jobId = jobIdFromEgressId(egressId);
  const job = await getRecorderJob(jobId);
  // Cannot reach it right now: not evidence of anything. Try again next pass.
  if (job === "unreachable") return false;

  if (job === null) {
    // The recorder has no such job (never started, or its disk was wiped). Only
    // call it dead once it is too old to still be a class in progress.
    if (startedAt.getTime() >= staleBefore) return false;
    await prisma.classRecording.update({
      where: { egressId },
      data: { status: "failed", endedAt: new Date(), error: "The recorder has no record of this class" },
    });
    return true;
  }

  const callback = jobViewToCallback(jobId, job);
  if (!callback) return false; // still recording, encoding or uploading
  const outcome = await finaliseRecording(callbackToEgress(callback));
  return outcome === "created" || outcome === "failed";
}

export async function reconcileRecordings(): Promise<{ checked: number; finalised: number }> {
  const client = egressClient();
  if (!client || !recordingConfigured()) return { checked: 0, finalised: 0 };

  // "active" rows belong here, and so do "restarting" ones — a segment
  // `restartRecordingIfNearingLimit` stopped ahead of LiveKit's duration cap
  // still needs its own webhook to land before it becomes a Material row, and
  // this is the net under that webhook same as for any other capture. A row
  // already sitting at "failed" or "aborted" already went through
  // `finaliseRecording` once and got that status from LiveKit's own report —
  // there is no second opinion to ask for, and re-finalising it by faking
  // `EGRESS_COMPLETE` (the bug this used to have) is exactly how a class that
  // genuinely never recorded ends up with a Material row pointing at a file
  // that was never written.
  // objectKey is not required here: a LiveKit row's own `listEgress` (below) can still carry a
  // terminal status and fileResults without it, and `finaliseRecording`'s failed/aborted branch
  // never touches objectKey at all. Requiring it used to mean an adopted row that predates this
  // fix — adoption once saved no objectKey — could never be checked and sat "active" forever,
  // both unreconciled and, worse, counted by `liveKitMinutes` below as still running every time
  // the spend estimate is read.
  const open = await prisma.classRecording.findMany({
    where: { status: { in: ["active", "restarting"] } },
    select: { egressId: true, startedAt: true },
  });
  if (open.length === 0) return { checked: 0, finalised: 0 };

  const staleBefore = Date.now() - STUCK_ACTIVE_HOURS * 3_600_000;
  let finalised = 0;
  for (const { egressId, startedAt } of open) {
    try {
      // Our own recorder's jobs are unknown to LiveKit — asking it would read as
      // "LiveKit has no record" and kill a perfectly good recording. The
      // recorder's own callback is the fast path; this is the net under it.
      if (isRecorderEgressId(egressId)) {
        if (await reconcileRecorderRecording(egressId, startedAt, staleBefore)) finalised += 1;
        continue;
      }
      // LiveKit answers an egress id it no longer knows about two different ways depending on how
      // old it is: a recent one comes back as an empty list, but an old enough one gets dropped from
      // its own index entirely and the Twirp call throws a 404 instead — caught below, not here, so
      // it must be treated exactly the same as the empty-list case rather than falling into the
      // generic catch, which used to just log it and leave the row stuck "active" forever (and, worse,
      // counted by `liveKitMinutes` as still running, for as long as it went unnoticed).
      let info: Awaited<ReturnType<typeof client.listEgress>>[number] | undefined;
      try {
        [info] = await client.listEgress({ egressId });
      } catch (error) {
        const status = (error as { status?: number } | null)?.status;
        const code = (error as { code?: string } | null)?.code;
        if (status !== 404 && code !== "not_found") throw error;
      }
      if (!info) {
        if (startedAt.getTime() < staleBefore) {
          await prisma.classRecording.update({
            where: { egressId },
            data: { status: "failed", endedAt: new Date(), error: "LiveKit has no record of this egress" },
          });
          finalised += 1;
        }
        continue;
      }
      // EGRESS_LIMIT_REACHED belongs here too — see the module comment on
      // this exact status in `finaliseRecording`. Without it, a row whose
      // webhook never arrived (the reconciler's whole reason to exist) would
      // sit here forever: `listEgress` keeps answering with a terminal
      // status this loop does not recognise as terminal, so `done` never
      // flips true and the row never gets a second chance at finalising.
      const done =
        info.status === EgressStatus.EGRESS_COMPLETE ||
        info.status === EgressStatus.EGRESS_FAILED ||
        info.status === EgressStatus.EGRESS_ABORTED ||
        info.status === EgressStatus.EGRESS_LIMIT_REACHED;
      if (!done) continue;

      const outcome = await finaliseRecording({
        egressId: info.egressId,
        status: info.status,
        error: info.error,
        fileResults: info.fileResults,
      });
      if (outcome === "created" || outcome === "failed") finalised += 1;
    } catch (error) {
      console.error(`Reconcile failed for egress ${egressId}:`, error);
    }
  }

  return { checked: open.length, finalised };
}
