import { getServerSession } from "next-auth";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { getStudentAccess } from "@/lib/student-access";
import { toPlayableUrl } from "@/lib/video-library";
import { notExpiredForStudents } from "@/lib/retention";
import { driveDownloadUrl, DRIVE_LINK_FILE_TYPE } from "@/lib/drive-import";
import { studentSeesBatch } from "@/lib/class-batch";
import { loadPreviousLevelPreview } from "@/lib/previous-level-preview";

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
        coTutors: { select: { lecturerId: true, role: true } },
      },
    });

    if (!student) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }

    // Same ledger-aware computation the portal itself uses — not a hand-rolled
    // `totalPaid >= requiredDeposit` that ignores the per-level ledger, the
    // Travel Package flat-deposit floor, admin grace, and payment-plan
    // adherence. This route ran that raw comparison directly and disagreed
    // with `/api/student/access` for exactly the students most likely to hit
    // it — promoted, waived, or on a payment plan.
    const access = await getStudentAccess(student.id);
    if (!access) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }
    const { tuitionFee, totalPaid, requiredDeposit } = access;

    const preview = !access.hasAccess && access.previousLevelOutstanding <= 0
      ? await loadPreviousLevelPreview({
          studentId: student.id,
          level: student.level,
          branchId: student.branchId,
          sessionSlot: student.sessionSlot,
        })
      : null;
    if (!access.hasAccess && !preview) {
      return NextResponse.json(
        {
          materials: [],
          locked: true,
          requiredDeposit,
          tuitionFee,
          totalPaid,
          message:
            access.lockReason === "previous_level_balance"
              ? `Settle your previous-level tuition balance of ${access.previousLevelOutstanding.toLocaleString()} NGN before paying for this level.`
              : access.lockReason === "unsettled_balance"
              ? `Settle your current-level tuition balance of ${access.currentLevelOutstanding.toLocaleString()} NGN to unlock course materials.`
              : requiredDeposit >= tuitionFee
              ? `Pay the full tuition of ${tuitionFee.toLocaleString()} NGN to unlock course materials.`
              : `Pay the deposit of ${requiredDeposit.toLocaleString()} NGN (${Math.round((requiredDeposit / tuitionFee) * 100)}%) to unlock course materials.`,
        },
        { status: 403 }
      );
    }

    /**
     * MATCH ON THE MATERIAL'S OWN LEVEL AS WELL AS ITS COURSE'S.
     *
     * This used to be `course: { level: student.level }` alone, and that is a
     * relation filter on a NULLABLE relation — so it silently excluded every
     * material with no course at all. `Material.courseId` became optional when
     * class recordings arrived (a recording belongs to a level and a date, not
     * to a course), and the lecturer upload route deliberately allows a null
     * course for anything that is not a document.
     *
     * The result: a tutor uploaded a class video, the row was written with
     * `level = "A1"` and no course, and it appeared for nobody. On this
     * database that was four of the eight A1 materials — half of everything at
     * the level, invisible, with no error anywhere to explain it.
     *
     * `/api/student/videos` had this right all along, which is what made the
     * bug so confusing to look at: the same upload showed on the Watch shelf
     * and not in Materials. The two queries now agree.
     */
    /**
     * OFFICE TARGETING NARROWS, IT NEVER WIDENS.
     *
     * The level match above is unchanged. On top of it, an office upload may
     * name one branch and/or one sitting (null = "every one"), and may be
     * hidden from students entirely (`visibleToStudents = false`, staff-only).
     * A tutor's own upload sets none of these, so it still reaches the whole
     * level exactly as before. Batch lives in the admission JSON and is applied
     * in memory below.
     */
    const records = preview?.materials ?? await prisma.material.findMany({
      where: {
        AND: [
          { OR: [{ level: preview?.level ?? student.level }, { course: { level: preview?.level ?? student.level } }] },
          { OR: [{ branchId: null }, { branchId: student.branchId }] },
          { OR: [{ sessionSlot: null }, { sessionSlot: student.sessionSlot }] },
          { visibleToStudents: true },
          // A class recording past its 14-day student window must not come back
          // here (this feeds the dashboard card and the live-room panel).
          notExpiredForStudents(),
        ],
      },
      include: {
        course: {
          select: { title: true, level: true },
        },
        lecturer: { select: { id: true, user: { select: { name: true, email: true } } } },
      },
      orderBy: { createdAt: "desc" },
    });

    // Same rule as the Watch shelf (lib/class-batch.ts): something aimed at one
    // batch is for that batch's students only.
    const visible = preview
      ? records
      : records.filter((material) => studentSeesBatch(material.batch, student.admission));

    /**
     * The client reads `fileUrl`; the column is `filePath`. Expose both so the
     * download link resolves instead of rendering as undefined.
     *
     * Through `toPlayableUrl` rather than a bare `startsWith("/")` test: a
     * bucket-hosted recording and a tutor's pasted YouTube link are both stored
     * as absolute URLs, and prefixing those with a slash produced
     * `/https://…`, a link that can only 404.
     */
    // Who sent this — shown on the student's materials list so a hybrid
    // student (two tutors) knows which one it came from. `Material.lecturerId`
    // already exists and is used server-side for tutor roster/notification
    // targeting, but was never surfaced to the student before now.
    const onlineCoTutorId = student.coTutors.find((row) => row.role === "online")?.lecturerId ?? null;
    const materials = visible.map((material) => {
      const { lecturer, ...rest } = material;
      const sentBy = lecturer
        ? {
            name: lecturer.user.name || lecturer.user.email,
            role:
              student.deliveryMode === "hybrid"
                ? material.lecturerId === onlineCoTutorId
                  ? ("online" as const)
                  : ("physical" as const)
                : null,
          }
        : null;
      // A Drive "view" link (some already sitting in the database from before
      // driveDownloadUrl existed) opens Google's own viewer, which can fail
      // silently in a phone's in-app browser — rewriting it to a direct
      // download at read time fixes every existing document, not just new
      // imports. Video/audio embeds (`/preview` links) are a different
      // fileType and are left alone — they need to stay embeddable, not
      // become a download.
      const fileUrl =
        material.fileType === DRIVE_LINK_FILE_TYPE
          ? driveDownloadUrl(toPlayableUrl(material.filePath))
          : toPlayableUrl(material.filePath);
      return { ...rest, fileUrl, sentBy };
    });

    return NextResponse.json({
      materials,
      locked: false,
      totalPaid,
      tuitionFee,
      preview: Boolean(preview),
      previewLevel: preview?.level ?? null,
      previewTotal: preview?.total ?? null,
    });
  } catch (error) {
    console.error("Error fetching materials:", error);
    return NextResponse.json(
      { error: "Failed to fetch materials" },
      { status: 500 }
    );
  }
}
