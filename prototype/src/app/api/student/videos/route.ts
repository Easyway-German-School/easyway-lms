import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getStudentAccess } from "@/lib/student-access";
import { isPlayableVideo, toPlayableUrl, type LibraryVideo, type VideoKind } from "@/lib/video-library";
import { isEmbeddedVideo, needsIframe, parseEmbed } from "@/lib/media-embed";
import { reconcileRecordingsSoon } from "@/lib/class-recorder";
import { canDownloadOffline } from "@/lib/delivery";
import { notExpiredForStudents } from "@/lib/retention";
import { studentSeesBatch } from "@/lib/class-batch";
import { loadPreviousLevelPreview } from "@/lib/previous-level-preview";

export const dynamic = "force-dynamic";

/**
 * Every video this student may watch, with their own position in each.
 *
 * Returned flat rather than pre-shelved: the shelves are a presentation
 * decision (see `buildShelves`), and keeping them client-side means a filter
 * or a search re-shelves instantly instead of costing a round trip on a
 * connection that may not have one to spare.
 */
export async function GET() {
  try {
    const session = await requireAuthSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const student = await prisma.student.findUnique({
      where: { userId: session.user.id },
      include: {
        payments: { where: { deletedAt: null } },
        branch: { select: { name: true } },
        coTutors: { select: { lecturerId: true } },
      },
    });

    if (!student) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }

    /**
     * Opening the shelf is the cue to go and collect anything still in the post.
     *
     * Fire-and-forget and throttled — see `reconcileRecordingsSoon`. The class
     * this student just left finishes encoding a few minutes after the room
     * empties, and this is the exact moment they come looking for it. Awaiting
     * it would make every student pay LiveKit's latency for one student's
     * missing tape, so we do not: the worst case is that it lands on the next
     * refresh instead of this one.
     */
    reconcileRecordingsSoon();

    // Same ledger-aware computation the portal itself uses — not a hand-rolled
    // copy that drifts when a student has a promotion, a waiver, legacy
    // arrears, or an on-track payment plan on their record.
    const access = await getStudentAccess(student.id);

    const preview = access && !access.hasAccess && access.previousLevelOutstanding <= 0
      ? await loadPreviousLevelPreview({
          studentId: student.id,
          level: student.level,
          branchId: student.branchId,
          sessionSlot: student.sessionSlot,
          videoOnly: true,
        })
      : null;
    if (access && !access.hasAccess && !preview) {
      const message =
        access.lockReason === "previous_level_balance"
          ? `Settle your previous-level tuition balance of ₦${access.previousLevelOutstanding.toLocaleString()} before paying for this level.`
          : access.lockReason === "unsettled_balance"
          ? `Settle your current-level tuition balance of ₦${access.currentLevelOutstanding.toLocaleString()} to restore the video library.`
          : access.requiredDeposit >= access.tuitionFee
          ? `Pay the full tuition of ₦${access.tuitionFee.toLocaleString()} to unlock the video library.`
          : `Pay your deposit of ₦${access.requiredDeposit.toLocaleString()} to unlock the video library.`;
      return NextResponse.json(
        {
          videos: [],
          locked: true,
          message,
        },
        { status: 403 },
      );
    }

    // A video belongs to this student if it is tagged with their level, or it
    // hangs off a course at their level, or — a private recording, which
    // deliberately carries NO level (see class-recorder.ts) — it was booked
    // for them specifically via the `privateClasses` relation.
    const now = new Date();
    // The tutor named onto this student — primary or any co-tutor. A recording
    // of their tutor's class is theirs to watch even when the room ran under a
    // branch/level/sitting that never matched their own record (see the same
    // escape hatch in liveSessionForStudent, live-presence.ts, and
    // `row.lecturerId` in class-recorder.ts).
    const teacherIds = [student.tutorId, ...student.coTutors.map((link) => link.lecturerId)].filter(
      (id): id is string => Boolean(id),
    );
    const candidates = preview?.materials ?? await prisma.material.findMany({
      where: {
        kind: { in: ["video", "recording"] },
        AND: [
          {
            OR: [
              { level: preview?.level ?? student.level },
              { course: { level: preview?.level ?? student.level } },
              { privateClasses: { some: { studentId: student.id } } },
              // `privateClassId: null` is load-bearing: without it a private
              // one-to-one tape would leak onto every OTHER student this same
              // tutor teaches, since lecturerId alone does not single out
              // which student the private lesson was for. A private
              // recording stays visible only through the relation above.
              ...(teacherIds.length
                ? [{ recording: { lecturerId: { in: teacherIds }, privateClassId: null } }]
                : []),
            ],
          },
          // Office targeting NARROWS, same as the Materials page: an upload may
          // name one branch and/or one sitting (null = every one), and may be
          // kept staff-only. This shelf ignored all of that, so a video the
          // office had NOT released to students still showed up here.
          { OR: [{ branchId: null }, { branchId: student.branchId }] },
          { OR: [{ sessionSlot: null }, { sessionSlot: student.sessionSlot }] },
          { visibleToStudents: true },
        ],
        // The 2-week student window (staff keep it forever — see retention.ts).
        ...notExpiredForStudents(now),
      },
      include: {
        course: { select: { title: true, level: true } },
        lecturer: { select: { user: { select: { name: true } } } },
        recording: { select: { privateClassId: true, studentExpiresAt: true, keepForever: true } },
      },
      orderBy: [{ recordedAt: "desc" }, { createdAt: "desc" }],
    });

    // THE BATCH: a class recording or a video aimed at the October batch is not
    // on the September batch's shelf. (Batch lives in the admission JSON, so it
    // is applied here, after the query. A private recording has no batch.)
    const records = preview
      ? candidates
      : candidates.filter((record) => studentSeesBatch(record.batch, student.admission));

    const progressRows = await prisma.videoProgress.findMany({
      where: { studentId: student.id, materialId: { in: records.map((record) => record.id) } },
    });
    const progressByMaterial = new Map(progressRows.map((row) => [row.materialId, row]));

    const videos: LibraryVideo[] = records
      // Belt and braces: a row mis-tagged as a video that the browser cannot
      // play would render an unplayable tile, which looks like a broken app.
      .filter((record) => isPlayableVideo(record.fileType))
      .map((record) => {
        const progress = progressByMaterial.get(record.id);
        // A linked video carries its URL in filePath; the player needs the
        // provider embed form instead, which is a different string.
        const embed = isEmbeddedVideo(record.fileType) ? parseEmbed(record.filePath) : null;
        const iframed = embed && needsIframe(embed.provider) ? embed : null;
        return {
          id: record.id,
          title: record.title,
          description: record.description,
          fileUrl: toPlayableUrl(record.filePath),
          thumbnailUrl: record.thumbnailPath ? toPlayableUrl(record.thumbnailPath) : null,
          durationSeconds: record.durationSeconds,
          kind: record.kind as VideoKind,
          level: record.level ?? record.course?.level ?? null,
          series: record.series,
          episodeNumber: record.episodeNumber,
          courseTitle: record.course?.title ?? null,
          lecturerName: record.lecturer?.user?.name ?? null,
          recordedAt: record.recordedAt?.toISOString() ?? null,
          createdAt: record.createdAt.toISOString(),
          positionSeconds: progress?.positionSeconds ?? 0,
          completed: progress?.completed ?? false,
          embedUrl: iframed?.embedUrl ?? null,
          embedLabel: embed?.label ?? null,
          isPrivate: Boolean(record.recording?.privateClassId),
          // Only a non-keep-forever recording actually expires for students.
          expiresAt:
            record.recording && !record.recording.keepForever
              ? record.recording.studentExpiresAt?.toISOString() ?? null
              : null,
        };
      });

    return NextResponse.json({
      videos,
      locked: false,
      level: student.level,
      // Whether this student is offered "save for offline" inside the app —
      // online, hybrid and private students are; physical group students get
      // the notes-offline upsell instead.
      canDownloadOffline: canDownloadOffline(student),
      preview: Boolean(preview),
      previewLevel: preview?.level ?? null,
      previewTotal: preview?.total ?? null,
    });
  } catch (error) {
    console.error("Failed to load the video library", error);
    return NextResponse.json({ error: "Failed to load the video library" }, { status: 500 });
  }
}
