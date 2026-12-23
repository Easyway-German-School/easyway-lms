import bcryptjs from "bcryptjs";
import { prisma, guardedPrisma, unguardedPrisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

import { requireCapability, scopedBranchIds } from "@/lib/admin-roles";
import { AGING_BUCKETS, focusPreset, type StudentFinance } from "@/lib/finance/receivables";
import { churnRiskPreset } from "@/lib/student-risk";
import { setStudentTutor, setStudentCoTutors } from "@/lib/tutor-pairing";
import { featuresForCurrentTenant } from "@/lib/tenant/features-server";
import { isOnlineBranch } from "@/lib/online-branch";
import { writeAudit } from "@/lib/prisma-guard";
import { notifyInBackground, KIND } from "@/lib/notify";
import { slotTitle } from "@/lib/school-settings";
import { assignStudentCode } from "@/lib/student-code";
import { generateTempPassword } from "@/lib/student-password";
import { defaultBatchMonth, readIntakeStartDayOverrides } from "@/lib/intake-server";
import { ensureChargeForLevel, reconcileCurrentLevelChargeForPathway } from "@/lib/tuition-charges";
import { isTravelPackagePathway } from "@/lib/payment";
import { reconcileTravelPackageStudent } from "@/lib/travel-package";
import { travelPackagePartPaymentNotice } from "@/lib/travel-package-notice";
import { normalizeProfileInput, mergeProfile, type StudentProfileInput } from "@/lib/student-profile";
import {
  archiveDeletedAccountHistory,
  FRESH_ENROLMENT_STUDENT_RESET,
  lookupEmailAccount,
} from "@/lib/deleted-account";
import { batchFromAdmission, MONTH_NAMES, monthNameToIndex, resolveBatchWindow, yearFromBatchLabel } from "@/lib/batch";
import { intakeMonthKey, startDayFor } from "@/lib/intake";
import { instantToZonedParts, zonedTimeToInstant } from "@/lib/school-time";
import { resolveUpcomingBatch } from "@/lib/batch-reservation";
import { HYBRID_SESSION_SLOTS } from "@/lib/hybrid-combo";
import { SET_LETTERS } from "@/lib/batch-splitting";
import { closeOpenEnrolment, openEnrolment, type EnrolmentOutcome } from "@/lib/student-enrolment";
import {
  buildRosterWhereClause,
  hasDerivedFilter as computeHasDerivedFilter,
  parseRosterFilters,
  ROSTER_INCLUDE,
  scoreAndFilterRoster,
} from "@/lib/student-roster-query";

// The "Reset roster" path soft-deletes every student in the tenant in chunks;
// on Neon that is a few hundred round trips and comfortably outruns the default
// serverless budget.
export const maxDuration = 60;

export async function GET(request: Request) {
  const gate = await requireCapability("students");
  if (!gate.ok) return gate.response;

  const url = new URL(request.url);
  const filters = parseRosterFilters(url);
  const page = parseInt(url.searchParams.get("page") || "1", 10) || 1;
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("pageSize") || "20", 10)));

  /**
   * BRANCH SCOPING — an admin restricted to specific branches (see
   * admin-roles.ts / AdminBranchAccess in the staff page) cannot see students
   * outside them, whatever branchId they pass in the query string. A request
   * for an out-of-scope branch is not told apart from one for a branch that
   * does not exist — an impossible id, rather than an error — so this cannot
   * be used to probe which branches exist.
   */
  const allowedBranchIds = scopedBranchIds(gate.admin);
  const whereClause = buildRosterWhereClause(filters, {
    tenantId: gate.session.user.tenantId,
    allowedBranchIds,
  });

  const derivedFilter = computeHasDerivedFilter(filters);

  /**
   * A derived filter (focus preset, risk preset, aging bucket, an id set, or a
   * tag/segment) cannot be pushed into SQL, so the page has to be cut after the
   * rule has run rather than before — see student-roster-query.ts.
   */
  const rawStudents = await prisma.student.findMany({
    where: whereClause,
    include: ROSTER_INCLUDE,
    orderBy: { createdAt: "desc" },
    ...(derivedFilter ? {} : { skip: (page - 1) * pageSize, take: pageSize }),
  });

  const now = new Date();
  const matched = scoreAndFilterRoster(rawStudents, filters, now);

  const totalCount = derivedFilter
    ? matched.length
    : await prisma.student.count({ where: whereClause });

  const pageRows = derivedFilter
    ? matched.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize)
    : matched;

  /**
   * MONEY FOLLOWS THE `payments` CAPABILITY, not the `students` one.
   *
   * This roster was handing every balance in the school to anyone who could
   * open it, which is the same leak the dashboard's at-risk table was fixed for
   * — a Secretary has `students` and deliberately does not have `payments`. The
   * row survives the strip; only the amounts come off, so the front desk still
   * sees who is behind and for how long, which is what they chase on.
   */
  const canSeeMoney = gate.admin.can("payments");
  const startDayOverrides = await readIntakeStartDayOverrides(gate.session.user.tenantId ?? null);

  const enriched = pageRows.map(({ student, finance, risk, segments }) => ({
    ...student,
    _finance: canSeeMoney ? finance : stripMoney(finance),
    // Not financial data, so it isn't gated behind the `payments` capability.
    _risk: risk,
    // Machine-derived classification — see lib/student-segments.ts. Combine
    // with the stored `tags` column client-side for one filterable list.
    _segments: segments,
    // Placed in an intake that has not opened: the learner's portal is a
    // countdown, so the roster says so instead of showing an ordinary lock.
    _waitingBatch: (() => {
      const upcoming = resolveUpcomingBatch(batchFromAdmission(student.admission), {
        registeredAt: student.createdAt,
        classesStartedAt: student.classesStartedAt,
        startDayOverrides,
        level: student.level,
      });
      return upcoming ? { label: upcoming.monthLabel, daysUntilStart: upcoming.daysUntilStart } : null;
    })(),
    // Kept under its old name so nothing that reads it breaks. It now comes off
    // the tuition fee rather than the sum of raised invoices: most students who
    // owe the school money have no Invoice row at all, so the old figure read
    // ₦0 for exactly the people worth chasing.
    _paymentSummary: canSeeMoney
      ? {
          totalPaid: finance.paid,
          totalInvoiced: finance.tuitionFee,
          balance: finance.owed,
        }
      : null,
  }));

  const focus = focusPreset(filters.focus);
  const riskFocus = focus ? null : churnRiskPreset(filters.focus);

  // Whether this school may put more than one tutor on an online / hybrid
  // student — drives the "Additional tutors" picker on the add / edit form.
  const sharedStudentsEnabled = (await featuresForCurrentTenant()).roster.sharedStudents;

  return NextResponse.json({
    students: enriched,
    totalCount,
    canSeeMoney,
    sharedStudentsEnabled,
    // The roster uses this to decide whether to offer "Reset roster" — the
    // bulk wipe is super-admin only, and the server enforces that too.
    adminRole: gate.admin.adminRole,
    // Echoed so the page can title and explain itself without keeping its own
    // copy of the wording — one edit to the preset changes both ends. Finance
    // and churn-risk presets share this one slot since a request only ever
    // matches one or the other.
    focus: focus
      ? { id: focus.id, label: focus.label, hint: focus.hint, tone: focus.tone }
      : riskFocus
        ? { id: riskFocus.id, label: riskFocus.label, hint: riskFocus.hint, tone: riskFocus.tone }
        : null,
    agingBucket: filters.agingBucket
      ? AGING_BUCKETS.find((bucket) => bucket.id === filters.agingBucket) ?? null
      : null,
    // Every id the filter matched, not just this page — so the page can
    // highlight consistently as the reader pages through.
    matchedIds: derivedFilter ? matched.map((entry) => entry.student.id) : null,
  });
}

/** The row without the amounts. Fields are dropped, not zeroed — see the note above. */
function stripMoney(finance: StudentFinance) {
  const {
    tuitionFee: _fee,
    requiredDeposit: _deposit,
    paid: _paid,
    owed: _owed,
    owedOnDeposit: _owedDeposit,
    progressPercent: _progress,
    ...rest
  } = finance;
  return rest;
}

export async function POST(request: Request) {
  const gate = await requireCapability("students");
  if (!gate.ok) return gate.response;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  // A password left blank is not an error here — the office is not always the
  // one who knows what to type, so an admin-created account gets a readable
  // temporary password minted for it, the same as a CSV or paste-many import.
  const password =
    typeof body.password === "string" && body.password.trim() ? body.password.trim() : generateTempPassword();
  const level = typeof body.level === "string" ? body.level : "A1";
  const branchId = typeof body.branchId === "string" ? body.branchId : null;
  const tutorId = typeof body.tutorId === "string" ? body.tutorId : null;
  // Extra tutors, online / hybrid only, and only when the platform has turned
  // `roster.sharedStudents` on for this school — enforced below, after the
  // student exists and their delivery mode is known.
  const coTutorIds = Array.isArray(body.coTutorIds)
    ? (body.coTutorIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0))
    : [];
  const status = typeof body.status === "string" ? body.status : "active";
  const studentType = body.studentType === "new" || body.studentType === "returning" ? body.studentType : null;
  if (
    body.studentType !== undefined &&
    body.studentType !== null &&
    body.studentType !== "" &&
    studentType === null
  ) {
    return NextResponse.json({ error: "Student type must be new or returning." }, { status: 400 });
  }
  const classType = body.classType === "private" ? "private" : "group";
  const sessionSlot = ["morning", "afternoon", "evening", "weekend"].includes(String(body.sessionSlot))
    ? String(body.sessionSlot)
    : "morning";
  const requestedDeliveryMode = body.deliveryMode === "hybrid" ? "hybrid" : "physical";
  // The pathway ("what Germany is for") is chosen on signup; before now the
  // manual-add form had no field for it and every admin-added student was
  // silently filed as "Language training".
  const pathway =
    typeof body.pathway === "string" && body.pathway.trim() ? body.pathway.trim() : "Language training";
  // Batch month — the timetable generator and the promotion engine both read
  // this off the admission blob, so a student added without it has no
  // level-end date and never auto-promotes. Stored as a bare month name
  // ("September") to match signup and the roster's Batch filter. When the
  // office leaves the field blank it falls back to the school's current intake
  // (lib/intake.ts) rather than landing empty; a mid-course returning student
  // gets their real month typed in, or fixed later on /admin/cohorts.
  const batch =
    typeof body.batch === "string" && body.batch.trim()
      ? body.batch.trim()
      : await defaultBatchMonth(gate.session.user.tenantId);
  const addBatchYear =
    typeof body.batchYear === "number" && Number.isInteger(body.batchYear) && body.batchYear >= 1900 && body.batchYear <= 2200
      ? body.batchYear
      : null;
  // Where the student lives — the signup form collects this into the admission
  // blob; the manual-add form now offers it too, chiefly for online students
  // who have no branch to place them.
  const city = typeof body.city === "string" ? body.city.trim() : "";
  const stateRegion = typeof body.state === "string" ? body.state.trim() : "";
  const country = typeof body.country === "string" ? body.country.trim() : "";
  // A profile photo the office set on the student's behalf. Only accept a URL
  // this app could have produced — the office is trusted, but a stray payload
  // should not be able to point an avatar at an arbitrary host.
  const photoUrlRaw = typeof body.photoUrl === "string" ? body.photoUrl.trim() : "";
  const photoUrl =
    photoUrlRaw && /^(\/uploads\/|\/api\/files\/|https:\/\/)/.test(photoUrlRaw) ? photoUrlRaw : "";
  // Money already collected before the student was put on the portal — same
  // idea as the CSV importer's "amount paid" column, so the paywall does not
  // lock someone out of a level they have already paid for.
  const amountPaid = Math.max(0, Math.round(Number(body.amountPaid) || 0));

  if (!name || !email) {
    return NextResponse.json({ error: "Name and email are required" }, { status: 400 });
  }

  if (password.length < 8) {
    return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 });
  }

  // `User` is a global model, so this lookup already sees every account in the
  // system, not just this tenant's — an email taken by a self-signup or a row
  // another admin just added is caught here. The message says what to do about
  // it rather than leaving the office to guess.
  //
  // A deleted student's email stays reserved by its tombstone. Re-adding that
  // student archives the old active billing/enrolment records before the
  // tombstone is reused; see lib/deleted-account.ts.
  const emailState = await lookupEmailAccount(email);
  if (emailState.kind === "live") {
    return NextResponse.json(
      {
        error:
          "That email already has an account. Search the student list for it — the person may already be on the portal, or another admin just added them.",
      },
      { status: 409 },
    );
  }
  const revivedUserId = emailState.kind === "deleted" ? emailState.userId : null;
  if (
    emailState.kind === "deleted" &&
    emailState.tenantId !== (gate.session.user.tenantId ?? null)
  ) {
    return NextResponse.json(
      { error: "That email belongs to a deleted student account from another school." },
      { status: 409 },
    );
  }

  let branchRow: { tenantId: string | null; name: string; mode: string | null } | null = null;
  if (branchId) {
    branchRow = await prisma.branch.findUnique({
      where: { id: branchId },
      select: { tenantId: true, name: true, mode: true },
    });
    if (!branchRow || (gate.session.user.tenantId && branchRow.tenantId !== gate.session.user.tenantId)) {
      return NextResponse.json({ error: "Branch not found" }, { status: 404 });
    }
  }

  /**
   * How this student attends — derived against the branch the same way signup
   * does, not taken on trust. Leaving this unset was the bug: every admin-added
   * student defaulted to "physical" even when placed in the Online branch, which
   * silently hid the Live class tab from them.
   */
  const deliveryMode = isOnlineBranch(branchRow) ? "online" : requestedDeliveryMode;
  if (
    deliveryMode === "hybrid" &&
    !HYBRID_SESSION_SLOTS.some((slot) => slot === sessionSlot)
  ) {
    return NextResponse.json(
      { error: "Hybrid classes use one shared session: choose morning or evening for both." },
      { status: 400 },
    );
  }

  const hashedPassword = await bcryptjs.hash(password, 10);

  const admissionBlob = {
    // `onboardedVia` is the invisible mark that switches on Becca's
    // "finish your profile" prompt — an office-added student never saw
    // the long sign-up form. See src/lib/profile-backfill.ts. Stamped
    // whether this is a fresh add or a revived tombstone: neither one
    // came through signup.
    onboardedVia: "manual-add",
    ...(phone ? { phone } : {}),
    ...(studentType ? { studentType } : {}),
    ...(batch ? { batch } : {}),
    ...(batch && addBatchYear ? { batchYear: addBatchYear } : {}),
    ...(city ? { city } : {}),
    ...(stateRegion ? { state: stateRegion } : {}),
    ...(country ? { country } : {}),
    ...(photoUrl ? { photoUrl } : {}),
  };
  // The typed twin of the admission blob — see lib/student-profile.ts. Reads
  // the same request body (with the already-sanitized `photoUrl`), so anything
  // this form collects lands in both places at once.
  const profileInput = normalizeProfileInput({ ...body, photoUrl });
  const studentFields = {
    ...(revivedUserId ? FRESH_ENROLMENT_STUDENT_RESET : {}),
    level,
    tenantId: gate.session.user.tenantId,
    branchId,
    status,
    tutorId,
    pathway,
    classType,
    sessionSlot,
    deliveryMode,
    ...(deliveryMode === "hybrid" ? { hybridOnlineSlot: sessionSlot } : {}),
    admission: admissionBlob,
  };

  try {
    if (revivedUserId) {
      await archiveDeletedAccountHistory(revivedUserId, gate.session.user.tenantId ?? null);
    }
    // Revived tombstone (see the pre-check above): the row is live again but
    // still carries the deleted student's old details, so update it into the
    // new ones rather than creating a second User against the same email. A
    // fresh add takes the create path unchanged.
    const user = revivedUserId
      ? await prisma.user.update({
          where: { id: revivedUserId },
          data: {
            email,
            name,
            password: hashedPassword,
            role: "STUDENT",
            tenantId: gate.session.user.tenantId,
            deletedAt: null,
            student: {
              upsert: {
                create: { ...studentFields, profile: { create: profileInput } },
                update: {
                  ...studentFields,
                  profile: { upsert: { create: profileInput, update: profileInput } },
                },
              },
            },
          },
        })
      : await prisma.user.create({
          data: {
            email,
            name,
            password: hashedPassword,
            role: "STUDENT",
            tenantId: gate.session.user.tenantId,
            student: {
              create: { ...studentFields, profile: { create: profileInput } },
            },
          },
        });

    const student = await prisma.student.findUnique({ where: { userId: user.id }, select: { id: true } });

    // Everything past the account itself is enrichment: a student code, the
    // up-front payment, the tuition charge, the enrolment row. NONE of it may
    // 500 the request now that the account exists — a transient DB blip on the
    // fifth of six round-trips used to throw here and leave the admin staring
    // at "Unable to create student" beside an account that was, in fact,
    // created. Each piece self-heals: the code via the `student-code-backfill`
    // cron, the rest by an admin edit.
    let studentCode: string | null = null;
    if (student) {
      try {
        studentCode = await assignStudentCode(student.id, { level, batch, branch: branchRow, classType });
      } catch (codeError) {
        console.error("Student code assignment failed on manual add", codeError);
      }

      // Record the up-front payment, if any was entered — mirrors the importer
      // so a mid-course student is not paywalled out of what they have paid for.
      if (amountPaid > 0) {
        try {
          await prisma.payment.create({
            data: {
              studentId: student.id,
              amount: amountPaid,
              currency: "NGN",
              status: "completed",
              method: "manual",
              description: "Recorded on manual add — paid before joining the portal",
              ...(gate.session.user.tenantId ? { tenantId: gate.session.user.tenantId } : {}),
            },
          });
        } catch (paymentError) {
          console.error("Up-front payment record failed on manual add", paymentError);
        }
      }

      // Open the tuition ledger for the level they start in, the same as signup
      // and the CSV import do. Non-fatal: a student can still be created if this
      // trips, and an admin adjustment can add the charge later.
      let manualAddCharge: { chargeId: string; amount: number } | null = null;
      try {
        manualAddCharge = await ensureChargeForLevel({ studentId: student.id, level, origin: "signup" });
      } catch (chargeError) {
        console.error("Tuition charge creation failed on manual add", chargeError);
      }

      // Travel Package is a flat ₦980,000 that replaces the per-level charge.
      // `ensureChargeForLevel` already prices it right when the pathway is set —
      // this is the belt-and-braces pass for the case where that call raced or
      // failed, so a Travel Package student added with an up-front payment can
      // never land on the portal reading "paid in full". No-op otherwise.
      try {
        await reconcileTravelPackageStudent({ studentId: student.id, setPathway: false });
      } catch (reconcileError) {
        console.error("Travel Package reconcile failed on manual add", reconcileError);
      }

      // Enrolment #1 — see lib/student-enrolment.ts. Non-fatal, same as above.
      try {
        await openEnrolment({
          studentId: student.id,
          level,
          branchId,
          tutorId,
          sessionSlot,
          classType,
          deliveryMode,
          batch,
          batchYear: batch ? addBatchYear : null,
          tenantId: gate.session.user.tenantId,
          tuitionChargeId: manualAddCharge?.chargeId ?? null,
          feeSnapshot: manualAddCharge?.amount ?? null,
        });
      } catch (enrolmentError) {
        console.error("Enrolment history creation failed on manual add", enrolmentError);
      }

      // Extra tutors — only for an online / hybrid student, and only when the
      // platform has enabled student sharing for this school. Non-fatal: the
      // account is already created, and the office can add co-tutors later
      // from the student's row.
      if (coTutorIds.length) {
        try {
          const features = await featuresForCurrentTenant();
          if (features.roster.sharedStudents && ["online", "hybrid"].includes(deliveryMode)) {
            await setStudentCoTutors({
              studentId: student.id,
              lecturerIds: coTutorIds,
              assignedById: gate.session.user.id,
              quiet: true,
            });
          }
        } catch (coTutorError) {
          console.error("Co-tutor assignment failed on manual add", coTutorError);
        }
      }
    }

    return NextResponse.json(
      {
        user: { id: user.id, email: user.email, name: user.name },
        classType,
        deliveryMode,
        studentCode,
        reEnrolled: Boolean(revivedUserId),
        // Handed back so the admin screen has it even when it typed nothing
        // and this route generated one — the only place it is ever shown.
        password,
      },
      { status: 201 },
    );
  } catch (error) {
    // A unique-constraint hit here is almost always the email: the pre-check
    // above is unscoped now, but a second admin adding the same person in the
    // same second still races it. Say so plainly rather than leaking Prisma's
    // "Unique constraint failed on the fields: (`email`)".
    const code = (error as { code?: string })?.code;
    const message = error instanceof Error ? error.message : "";
    if (code === "P2002" || /Unique constraint failed/i.test(message)) {
      return NextResponse.json(
        {
          error:
            "That email already has an account. Search the student list for it — the person may already be on the portal, or another admin just added them.",
        },
        { status: 409 },
      );
    }
    // Log it — "Unable to create student" told the office nothing, and the
    // detail below is only in the JSON body, which the form does not show.
    console.error("Manual add-student failed", error);
    return NextResponse.json(
      {
        error: "Unable to create student",
        detail: message || "Unknown",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const gate = await requireCapability("students");
  if (!gate.ok) return gate.response;

  const body = await request.json().catch(() => ({}));
  const studentId = typeof body.studentId === "string" ? body.studentId : "";
  const name = typeof body.name === "string" ? body.name.trim() : undefined;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : undefined;
  const level = typeof body.level === "string" ? body.level : undefined;
  const branchId = typeof body.branchId === "string" ? body.branchId : null;
  const tutorId = typeof body.tutorId === "string" ? body.tutorId : null;
  // The COMPLETE desired set of extra tutors — only read when the key is
  // present, so an unrelated edit never touches the shared-tutor list.
  const coTutorIds =
    body.coTutorIds !== undefined && Array.isArray(body.coTutorIds)
      ? (body.coTutorIds as unknown[]).filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0,
        )
      : undefined;
  const status = typeof body.status === "string" ? body.status : undefined;
  const studentType =
    body.studentType === null || body.studentType === ""
      ? null
      : body.studentType === "new" || body.studentType === "returning"
        ? body.studentType
        : undefined;
  if (body.studentType !== undefined && studentType === undefined) {
    return NextResponse.json({ error: "Student type must be new or returning." }, { status: 400 });
  }
  const classType = body.classType === "private" || body.classType === "group" ? body.classType : undefined;
  const sessionSlot = ["morning", "afternoon", "evening", "weekend"].includes(String(body.sessionSlot))
    ? String(body.sessionSlot)
    : undefined;
  const requestedDeliveryMode = body.deliveryMode === "hybrid" || body.deliveryMode === "physical"
    ? body.deliveryMode
    : undefined;
  // The pairing a hybrid student attends — see lib/hybrid-combo.ts. Only
  // "morning"/"evening" are real online sittings (the school never runs an
  // online afternoon or weekend), so anything else is ignored rather than
  // silently written.
  const hybridOnlineSlot = ["morning", "evening"].includes(String(body.hybridOnlineSlot))
    ? String(body.hybridOnlineSlot)
    : undefined;
  // Which set of a SPLIT cohort this student is in (see lib/batch-splitting.ts)
  // — a hand move from Set A to Set B, or back to no set at all. "" clears it;
  // left out of the body entirely, it is untouched by an unrelated edit.
  const signupSet =
    body.signupSet === undefined
      ? undefined
      : body.signupSet === null || body.signupSet === ""
        ? null
        : typeof body.signupSet === "string" && (SET_LETTERS as readonly string[]).includes(body.signupSet.toUpperCase())
          ? body.signupSet.toUpperCase()
          : "invalid";
  if (signupSet === "invalid") {
    return NextResponse.json(
      { error: `Set must be one of ${SET_LETTERS.join(", ")}, or empty to clear it.` },
      { status: 400 },
    );
  }
  const newPassword = typeof body.password === "string" ? body.password : "";
  const pathway = typeof body.pathway === "string" && body.pathway.trim() ? body.pathway.trim() : undefined;
  // Only touched when the key is present at all, so an edit that isn't about
  // the phone number (a status change, a tutor swap) never clobbers it. Batch
  // month follows the same rule — both live inside the admission JSON blob.
  const phone = typeof body.phone === "string" ? body.phone.trim() : undefined;
  const batchRaw = typeof body.batch === "string" ? body.batch.trim() : undefined;
  const batchYear = typeof body.batchYear === "number" ? body.batchYear : undefined;
  if (
    body.batchYear !== undefined &&
    (!Number.isInteger(body.batchYear) || Number(body.batchYear) < 1900 || Number(body.batchYear) > 2200)
  ) {
    return NextResponse.json({ error: "Batch year must be a valid year." }, { status: 400 });
  }
  if (batchRaw && monthNameToIndex(batchRaw) === null) {
    return NextResponse.json({ error: "Choose a valid batch month." }, { status: 400 });
  }
  // Location + photo live in the same admission blob — only touched when their
  // key is present, so an unrelated edit never wipes what signup collected.
  const city = typeof body.city === "string" ? body.city.trim() : undefined;
  const stateRegion = typeof body.state === "string" ? body.state.trim() : undefined;
  const country = typeof body.country === "string" ? body.country.trim() : undefined;
  const photoUrlRaw = typeof body.photoUrl === "string" ? body.photoUrl.trim() : undefined;
  const photoUrl =
    photoUrlRaw === undefined
      ? undefined
      : photoUrlRaw && /^(\/uploads\/|\/api\/files\/|https:\/\/)/.test(photoUrlRaw)
        ? photoUrlRaw
        : "";

  if (!studentId) {
    return NextResponse.json({ error: "Student ID is required" }, { status: 400 });
  }

  try {
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: {
        user: true,
        branch: { select: { tenantId: true } },
        profile: true,
        enrolments: {
          where: { outcome: "ongoing", deletedAt: null },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { batchMonth: true, batchYear: true },
        },
      },
    });
    if (!student) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }

    // Same ownership rule as GET/DELETE — a no-branch student is still ours if
    // their user account or their own row carries the tenant.
    if (!ownedByTenant(student, gate.session.user.tenantId ?? null)) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }

    const existingAdmission = (student.admission ?? {}) as Record<string, unknown>;
    const existingBatch =
      typeof existingAdmission.batch === "string" && existingAdmission.batch.trim()
        ? existingAdmission.batch.trim()
        : null;
    const existingMonthIndex = monthNameToIndex(existingBatch);
    const ongoingEnrolment = student.enrolments?.[0] ?? null;
    // The year the roster and portal show today: a year written into the
    // label, the current enrolment's year for this month, then the admission year.
    const existingBatchYear =
      yearFromBatchLabel(existingBatch) ??
      (ongoingEnrolment?.batchYear && monthNameToIndex(ongoingEnrolment.batchMonth) === existingMonthIndex
        ? ongoingEnrolment.batchYear
        : null) ??
      (typeof existingAdmission.batchYear === "number"
        ? existingAdmission.batchYear
        : existingBatch
          ? resolveBatchWindow(existingBatch, { registeredAt: student.createdAt })?.year ?? null
          : null);
    // Stored as the bare month plus `batchYear`. A year sent on its own edits
    // the year of the batch already on file.
    const batch: string | undefined =
      batchRaw !== undefined
        ? batchRaw
          ? MONTH_NAMES[monthNameToIndex(batchRaw) as number]
          : ""
        : batchYear !== undefined && existingMonthIndex !== null
          ? MONTH_NAMES[existingMonthIndex]
          : undefined;
    const effectiveBatch =
      batch !== undefined
        ? batch || null
        : existingBatch;
    // Never re-guess the year of an unchanged month from the account's creation
    // date: an edit that only touched a phone number used to rewrite a correct
    // "September 2026" as "September 2027" that way.
    const effectiveBatchYear =
      batch !== undefined
        ? batch
          ? batchYear ??
            yearFromBatchLabel(batchRaw) ??
            (monthNameToIndex(batch) === existingMonthIndex ? existingBatchYear : null) ??
            resolveBatchWindow(batch, { registeredAt: student.createdAt })?.year ??
            null
          : null
        : typeof existingAdmission.batchYear === "number"
          ? existingAdmission.batchYear
          : effectiveBatch
            ? resolveBatchWindow(effectiveBatch, { registeredAt: student.createdAt })?.year ?? null
            : null;

    if (email && email !== student.user.email) {
      // Catches a live account AND a soft-deleted tombstone still holding the
      // address (see lib/deleted-account.ts) — the plain `findUnique` would
      // miss the latter and then the update below would hit the email unique
      // index. Reclaiming a deleted account is the add form's job, not an
      // edit's, so here we just say why the change cannot go through.
      const target = await lookupEmailAccount(email);
      if (target.kind === "live") {
        return NextResponse.json({ error: "Email already registered" }, { status: 400 });
      }
      if (target.kind === "deleted") {
        return NextResponse.json(
          {
            error:
              "That email belongs to a deleted student. Re-add them from the Add student form instead — it will bring their account back.",
          },
          { status: 400 },
        );
      }
    }

    const updateUser = {} as { name?: string; email?: string; password?: string };
    if (name) updateUser.name = name;
    if (email) updateUser.email = email;

    if (newPassword) {
      if (newPassword.length < 8) {
        return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 });
      }
      updateUser.password = await bcryptjs.hash(newPassword, 10);
    }

    let branchRow: { tenantId: string | null; name: string; mode: string | null } | null = null;
    if (branchId) {
      branchRow = await prisma.branch.findUnique({
        where: { id: branchId },
        select: { tenantId: true, name: true, mode: true },
      });
      if (!branchRow || (gate.session.user.tenantId && branchRow.tenantId !== gate.session.user.tenantId)) {
        return NextResponse.json({ error: "Branch not found" }, { status: 404 });
      }
    }

    const updateStudent = {} as {
      level?: string;
      branchId?: string | null;
      status?: string;
      classType?: string;
      sessionSlot?: string;
      deliveryMode?: string;
      hybridOnlineSlot?: string;
      signupSet?: string | null;
      pathway?: string;
      tags?: string[];
      classesStartedAt?: Date | null;
      startConfirmedAt?: Date | null;
      startConfirmedVia?: string | null;
      // JSON blob field — typed loosely on purpose, same as whereClause above.
      admission?: any;
    };
    // Admin-authored classification chips (see lib/student-segments.ts). Only
    // touched when the key is present — same read-if-present rule as the
    // admission fields — so an edit that isn't about tags never clears them.
    if (Array.isArray(body.tags)) {
      updateStudent.tags = body.tags
        .filter((tag: unknown): tag is string => typeof tag === "string" && tag.trim().length > 0)
        .map((tag: string) => tag.trim());
    }
    if (level) updateStudent.level = level;
    if (pathway) updateStudent.pathway = pathway;
    /**
     * The phone number lives inside the JSON admission blob rather than a
     * column of its own — see the signup route, which writes it the same way.
     * Read-modify-write so editing the phone here never wipes out whatever
     * else the admission form collected (father's phone, city, and so on).
     */
    if (
      phone !== undefined ||
      body.studentType !== undefined ||
      batch !== undefined ||
      city !== undefined ||
      stateRegion !== undefined ||
      country !== undefined ||
      photoUrl !== undefined
    ) {
      const existingAdmission = (student.admission ?? {}) as Record<string, unknown>;
      const nextAdmission = { ...existingAdmission };
      if (phone !== undefined) nextAdmission.phone = phone || undefined;
      if (body.studentType !== undefined) {
        if (studentType) nextAdmission.studentType = studentType;
        else delete nextAdmission.studentType;
      }
      if (batch !== undefined) {
        if (batch) {
          nextAdmission.batch = batch;
          nextAdmission.batchYear = effectiveBatchYear;
        } else {
          delete nextAdmission.batch;
          delete nextAdmission.batchYear;
        }
      }
      if (city !== undefined) nextAdmission.city = city || undefined;
      if (stateRegion !== undefined) nextAdmission.state = stateRegion || undefined;
      if (country !== undefined) nextAdmission.country = country || undefined;
      if (photoUrl !== undefined) nextAdmission.photoUrl = photoUrl || undefined;
      updateStudent.admission = nextAdmission;
    }

    /**
     * Moving a student to a new batch from this form must reopen the
     * countdown lock if the new batch hasn't started yet — otherwise a
     * student moved from a started September batch to an unstarted October
     * one keeps their OLD classesStartedAt/startConfirmedAt on file, and
     * resolveUpcomingBatch's guard against stale locks ("a confirmed first
     * day that already passed beats the label" — see batch-reservation.ts)
     * reads that as "this student already started class", leaving their
     * portal open through a batch they haven't actually begun. Only clears
     * when the label itself is genuinely readable as upcoming (deliberately
     * omitting the student's existing classesStartedAt from this check,
     * since that stale value is exactly what we're deciding whether to
     * reset) — a same-batch edit or a move to an already-started batch
     * leaves these fields untouched.
     *
     * SELF-HEAL: a batch change made before this reset existed (or one that
     * silently failed to apply) can leave a student with a `classesStartedAt`
     * that predates the batch label's own start date — impossible on its
     * face, since a batch cannot have "started" before it starts. Any save
     * that touches this student while that inconsistency is on file clears
     * it too, even when `batch` itself didn't change on this particular
     * request, so the very next edit (any edit) repairs a stuck record
     * instead of requiring the office to re-toggle the batch dropdown.
     */
    if (batch !== undefined) {
      const batchMonthIndex = batch ? monthNameToIndex(batch) : null;
      const batchChanged =
        batchMonthIndex !== existingMonthIndex ||
        (batch ? effectiveBatchYear !== existingBatchYear : existingBatchYear !== null);
      const now = new Date();
      // Year-qualified, so the lock reads exactly the year chosen here.
      const nowMovedToUpcoming = batch
        ? resolveUpcomingBatch(effectiveBatchYear !== null ? `${batch} ${effectiveBatchYear}` : batch, {
            registeredAt: student.createdAt,
            now,
          })
        : null;
      const staleLock =
        !batchChanged &&
        nowMovedToUpcoming !== null &&
        student.classesStartedAt !== null &&
        student.classesStartedAt.getTime() < nowMovedToUpcoming.startsOn.getTime();
      if ((batchChanged || staleLock) && nowMovedToUpcoming) {
        updateStudent.classesStartedAt = null;
        updateStudent.startConfirmedAt = null;
        updateStudent.startConfirmedVia = null;
      } else if (
        batchChanged &&
        batchMonthIndex !== null &&
        effectiveBatchYear !== null &&
        student.classesStartedAt
      ) {
        /**
         * Moved to a batch that has already begun. A confirmed first day from
         * a different month or year would otherwise stay behind — a first day
         * in November 2027 on a student now in November 2026 reads as "never
         * started" to graduation and keeps the level countdown a year out.
         * It moves onto the chosen batch's opening day for their level.
         */
        const started = instantToZonedParts(student.classesStartedAt);
        if (started.year !== effectiveBatchYear || started.month - 1 !== batchMonthIndex) {
          const overrides = await readIntakeStartDayOverrides(student.tenantId);
          const key = intakeMonthKey(effectiveBatchYear, batchMonthIndex);
          const day = startDayFor(overrides, key, level || student.level);
          const opensOn = zonedTimeToInstant(`${key}-${String(day).padStart(2, "0")}`, "00:00");
          if (opensOn.getTime() <= now.getTime()) {
            updateStudent.classesStartedAt = opensOn;
            updateStudent.startConfirmedAt = now;
            updateStudent.startConfirmedVia = "admin-batch-edit";
          }
        }
      }
    }

    if (body.branchId !== undefined) updateStudent.branchId = branchId;
    /**
     * deliveryMode follows the branch — an admin moving a student INTO the
     * Online branch must not leave them stranded on "physical" with no Live
     * class tab. Only recomputed when the branch or an explicit hybrid/physical
     * choice is actually part of this request, so an unrelated edit (name,
     * status) does not quietly reset a campus student who was set to hybrid.
     */
    if (body.branchId !== undefined || requestedDeliveryMode) {
      const effectiveBranch = branchId ? branchRow : null;
      if (isOnlineBranch(effectiveBranch)) {
        updateStudent.deliveryMode = "online";
      } else if (requestedDeliveryMode) {
        updateStudent.deliveryMode = requestedDeliveryMode;
      } else if (body.branchId !== undefined) {
        updateStudent.deliveryMode = "physical";
      }
    }
    if (status) updateStudent.status = status;
    if (classType) updateStudent.classType = classType;
    if (sessionSlot) updateStudent.sessionSlot = sessionSlot;
    if (signupSet !== undefined) updateStudent.signupSet = signupSet;
    // A legacy mismatch survives unrelated edits. Any new/changed hybrid
    // assignment must use the same supported time for both attendance modes.
    const effectiveDeliveryMode = updateStudent.deliveryMode ?? student.deliveryMode;
    const nextSessionSlot = sessionSlot ?? student.sessionSlot;
    const hybridAssignmentChanged =
      effectiveDeliveryMode === "hybrid" &&
      (nextSessionSlot !== student.sessionSlot ||
        (hybridOnlineSlot !== undefined && hybridOnlineSlot !== student.hybridOnlineSlot) ||
        (requestedDeliveryMode === "hybrid" && student.deliveryMode !== "hybrid"));
    if (hybridAssignmentChanged && !HYBRID_SESSION_SLOTS.some((slot) => slot === nextSessionSlot)) {
      return NextResponse.json(
        { error: "Hybrid classes use one shared session: choose morning or evening for both." },
        { status: 400 },
      );
    }
    if (effectiveDeliveryMode === "hybrid") {
      if (hybridAssignmentChanged && hybridOnlineSlot && hybridOnlineSlot !== nextSessionSlot) {
        return NextResponse.json(
          { error: "Hybrid classes use one shared session: choose morning or evening for both." },
          { status: 400 },
        );
      }
      if (hybridAssignmentChanged) updateStudent.hybridOnlineSlot = nextSessionSlot;
    }

    /**
     * "YOUR CLASS TIME HAS CHANGED" — the same stamp, audit row and notification
     * /admin/settings sends when a closed cell auto-migrates a whole cohort (see
     * that route), fired here too. Moving ONE student's session or attendance
     * mode from this form used to happen in total silence — no bell, no Becca
     * card on their next page, no audit trail — even though it is exactly the
     * same fact about their week as the bulk case. A hybrid student's online
     * sitting is corrected the same way — when a hybrid schedule changes, both
     * attendance modes move to the same morning or evening session.
     */
    const sessionSlotChanged = Boolean(sessionSlot && sessionSlot !== student.sessionSlot);
    const deliveryModeChanged = Boolean(
      updateStudent.deliveryMode && updateStudent.deliveryMode !== student.deliveryMode,
    );
    const hybridOnlineSlotChanged = Boolean(
      updateStudent.hybridOnlineSlot && updateStudent.hybridOnlineSlot !== student.hybridOnlineSlot,
    );
    const stampLevel = level || student.level;
    if (sessionSlotChanged || deliveryModeChanged || hybridOnlineSlotChanged) {
      const admissionForStamp = (updateStudent.admission ?? student.admission ?? {}) as Record<string, unknown>;
      updateStudent.admission = {
        ...admissionForStamp,
        scheduleChange:
          sessionSlotChanged || hybridOnlineSlotChanged
            ? {
                kind: "slot",
                level: stampLevel,
                from: student.sessionSlot,
                to: sessionSlot || student.sessionSlot,
                onlineFrom: student.hybridOnlineSlot,
                onlineTo: hybridOnlineSlot || student.hybridOnlineSlot,
                at: new Date().toISOString(),
                by: "admin",
              }
            : {
                kind: "mode",
                level: stampLevel,
                from: student.deliveryMode,
                to: updateStudent.deliveryMode,
                at: new Date().toISOString(),
                by: "admin",
              },
      };
    }

    await prisma.user.update({ where: { id: student.userId }, data: updateUser });
    await prisma.$transaction(async (tx) => {
      await tx.student.update({ where: { id: studentId }, data: updateStudent });
      if (batch !== undefined || sessionSlot || classType || requestedDeliveryMode || body.branchId !== undefined || body.tutorId !== undefined) {
        const activeEnrolmentData: {
          batchMonth?: string | null;
          batchYear?: number | null;
          startedAt?: Date;
          sessionSlot?: string;
          classType?: string;
          deliveryMode?: string;
          branchId?: string | null;
          tutorId?: string | null;
        } = {};
        if (!(level && level !== student.level)) {
          if (batch !== undefined) {
            activeEnrolmentData.batchMonth = batch || null;
            activeEnrolmentData.batchYear = effectiveBatchYear;
            if (updateStudent.classesStartedAt) activeEnrolmentData.startedAt = updateStudent.classesStartedAt;
          }
          if (sessionSlot) activeEnrolmentData.sessionSlot = sessionSlot;
          if (classType) activeEnrolmentData.classType = classType;
          if (updateStudent.deliveryMode) activeEnrolmentData.deliveryMode = updateStudent.deliveryMode;
          if (body.branchId !== undefined) activeEnrolmentData.branchId = branchId;
          if (body.tutorId !== undefined) activeEnrolmentData.tutorId = tutorId;
        }
        if (Object.keys(activeEnrolmentData).length > 0) {
          await tx.studentEnrolment.updateMany({
            where: { studentId, outcome: "ongoing", deletedAt: null },
            data: activeEnrolmentData,
          });
        }
      }
    });

    if (sessionSlotChanged || deliveryModeChanged || hybridOnlineSlotChanged) {
      await writeAudit(unguardedPrisma, {
        action: "studentScheduleMoved",
        model: "Student",
        recordId: studentId,
        severity: "notice",
        summary: `${student.user.name ?? "Student"}: ${
          sessionSlotChanged ? `session ${student.sessionSlot} to ${sessionSlot}` : ""
        }${sessionSlotChanged && (deliveryModeChanged || hybridOnlineSlotChanged) ? ", " : ""}${
          deliveryModeChanged ? `delivery ${student.deliveryMode} to ${updateStudent.deliveryMode}` : ""
        }${deliveryModeChanged && hybridOnlineSlotChanged ? ", " : ""}${
          hybridOnlineSlotChanged ? `online sitting ${student.hybridOnlineSlot ?? "none"} to ${hybridOnlineSlot}` : ""
        } (manual edit)`,
        before: {
          sessionSlot: student.sessionSlot,
          deliveryMode: student.deliveryMode,
          hybridOnlineSlot: student.hybridOnlineSlot,
        },
        after: {
          sessionSlot: sessionSlot || student.sessionSlot,
          deliveryMode: updateStudent.deliveryMode || student.deliveryMode,
          hybridOnlineSlot: hybridOnlineSlot || student.hybridOnlineSlot,
        },
      });

      const attendingAs = (mode?: string) => (mode === "physical" ? "on campus" : mode ?? "");
      notifyInBackground({
        to: { studentIds: [studentId] },
        kind: KIND.classSessionChanged,
        severity: "warning",
        title: "Your class time has changed",
        message: sessionSlotChanged || hybridOnlineSlotChanged
          ? `Your ${stampLevel} class has moved to the ${slotTitle(sessionSlot || student.sessionSlot)}${
              hybridOnlineSlotChanged ? ` / online ${slotTitle(hybridOnlineSlot!)}` : ""
            } session${
              deliveryModeChanged ? ` and you are now attending ${attendingAs(updateStudent.deliveryMode)}` : ""
            }. Your timetable is already updated — open your dashboard for the details.`
          : `You are now attending your ${stampLevel} class ${attendingAs(updateStudent.deliveryMode)}. Your timetable is already updated — open your dashboard for the details.`,
        link: "/dashboard",
        push: true,
      });
    }

    /**
     * Moving a student ONTO the Travel Package pathway from this form is not
     * just a label change: Travel Package is a flat ₦980,000 that replaces the
     * per-level ladder, so their tuition ledger has to carry the one ₦980,000
     * charge instead of whatever A1/A2 charge signup raised. Without this, a
     * student the office "converts" here keeps a ~₦150k charge and still reads
     * as paid-in-full on their own portal. `setPathway: false` — the update
     * above already wrote it. The student is told separately (see below) when
     * this changes them from settled to owing.
     */
    let travelPackageReconcile: Awaited<ReturnType<typeof reconcileTravelPackageStudent>> = null;
    const movedToTravelPackage =
      isTravelPackagePathway(pathway) && !isTravelPackagePathway(student.pathway);
    if (movedToTravelPackage) {
      try {
        travelPackageReconcile = await reconcileTravelPackageStudent({ studentId, setPathway: false });
      } catch (reconcileError) {
        console.error("Travel Package reconcile failed on admin edit", { studentId, reconcileError });
      }
    }

    /**
     * EVERY OTHER PATHWAY CHANGE — the general case Travel Package's own
     * repair above does not cover. Changing a student's pathway here (fixing
     * an "Exam Preparatory" picked by mistake, say) silently left the price
     * exactly where it was: `TuitionCharge.amount` is frozen on purpose, and
     * only Travel Package had a repair for it, and only going ONTO that
     * pathway — switching back OFF it, or between any two ordinary pathways,
     * left the sticker price stuck. `reconcileCurrentLevelChargeForPathway`
     * fixes the current level's own charge to the new pathway's real price,
     * but only while nothing has been paid toward it yet — a naira already
     * allocated against the old price is left for a person to reconcile by
     * hand, not silently rewritten.
     */
    const pathwayChanged = Boolean(pathway && pathway !== student.pathway);
    let pathwayReprice: Awaited<ReturnType<typeof reconcileCurrentLevelChargeForPathway>> = null;
    if (pathwayChanged && !movedToTravelPackage) {
      try {
        pathwayReprice = await reconcileCurrentLevelChargeForPathway(studentId);
      } catch (repriceError) {
        console.error("Pathway re-price failed on admin edit", { studentId, repriceError });
      }
    }

    /**
     * Enrolment history — see lib/student-enrolment.ts. Two things can end or
     * start a stint here, independently of the "Promotions" flow in
     * promotion.ts, which already handles the normal level-up case:
     *
     *   - the office moves a student to graduated/withdrawn: close the open
     *     enrolment with that outcome.
     *   - the office brings a graduated/withdrawn student back to active: a
     *     genuine re-enrolment, so a fresh `ongoing` row opens — this is what
     *     makes them read as a RETURNING student from here on.
     *   - an ad-hoc level correction from this form (not through Promotions):
     *     closes the old level's row and opens the new one, the same as a
     *     promotion would.
     *
     * "paused" is deliberately not a boundary here — see setHeldBack in
     * germany-journey-server.ts for the reasoning: a pause is a flag on the
     * CURRENT stint, not the end of one.
     */
    const levelChanged = Boolean(level && level !== student.level);
    const enteringTerminal =
      Boolean(status) && status !== student.status && (status === "graduated" || status === "withdrawn");
    const leavingTerminal =
      Boolean(status) &&
      status !== student.status &&
      status === "active" &&
      (student.status === "graduated" || student.status === "withdrawn");

    let levelCharge: Awaited<ReturnType<typeof ensureChargeForLevel>> = null;
    let levelSyncWarning: string | null = null;
    if (levelChanged || enteringTerminal || leavingTerminal) {
      try {
        if (enteringTerminal) {
          await closeOpenEnrolment(studentId, {
            outcome: (status === "graduated" ? "completed" : "withdrawn") as EnrolmentOutcome,
          });
        } else if (levelChanged) {
          await closeOpenEnrolment(studentId, { outcome: "completed" });
        }

        if (levelChanged || leavingTerminal) {
          levelCharge = await ensureChargeForLevel({
            studentId,
            level: level || student.level,
            origin: "admin",
          });
          if (!levelCharge) {
            levelSyncWarning =
              "The student record changed, but the tuition charge could not be synced. Run Mission Control's current-level tuition repair.";
            console.error("Tuition charge synchronization failed on admin edit", { studentId, level: level || student.level });
          }
        }

        if (levelChanged || leavingTerminal) {
          const effectiveAdmission = (updateStudent.admission ?? student.admission ?? {}) as Record<string, unknown>;
          await openEnrolment({
            studentId,
            level: level || student.level,
            branchId: body.branchId !== undefined ? branchId : student.branchId,
            tutorId: body.tutorId !== undefined ? tutorId : student.tutorId,
            sessionSlot: sessionSlot || student.sessionSlot,
            classType: classType || student.classType,
            deliveryMode: updateStudent.deliveryMode || student.deliveryMode,
            batch: typeof effectiveAdmission.batch === "string" ? effectiveAdmission.batch : undefined,
            batchYear: effectiveBatchYear,
            tenantId: gate.session.user.tenantId,
            tuitionChargeId: levelCharge?.chargeId ?? null,
            feeSnapshot: levelCharge?.amount ?? null,
          });
        }
      } catch (enrolmentError) {
        console.error("Enrolment history update failed on admin edit", { studentId, enrolmentError });
        levelSyncWarning =
          "The student record changed, but the current enrolment or tuition snapshot could not be synced. Run Mission Control's current-level tuition repair.";
      }
    }

    /**
     * The structured profile — see lib/student-profile.ts. Reads BOTH the
     * legacy top-level fields (phone/city/state/country/photoUrl, which the
     * manual-add form has always sent) and an optional `body.profile` object
     * (the Student 360 dossier's edit panel sends the full field set there).
     * Merged against the existing row rather than replaced, so editing one
     * field on the dossier can never blank out the rest.
     */
    const profileIncoming = normalizeProfileInput({
      ...body,
      ...(body.profile && typeof body.profile === "object" ? (body.profile as Record<string, unknown>) : {}),
      ...(phone !== undefined ? { phone } : {}),
      ...(city !== undefined ? { city } : {}),
      ...(stateRegion !== undefined ? { stateRegion } : {}),
      ...(country !== undefined ? { country } : {}),
      ...(photoUrl !== undefined ? { photoUrl } : {}),
    });
    if (Object.keys(profileIncoming).length > 0) {
      const merged = mergeProfile(student.profile ?? {}, profileIncoming);
      /**
       * Written through the unscoped client on purpose.
       *
       * The tenant filter adds the acting admin's school id to every upsert
       * lookup. A profile saved before that column existed — or saved with a
       * blank school id — does not match, and Prisma then throws P2025
       * ("depends on one or more records that were required but were not
       * found") instead of updating the row. The edit form dies on city,
       * country or photo, which all live on this row. The student was already
       * authorised above, and the row is keyed by that student's own id, so
       * looking it up without the school filter is the safe write.
       *
       * The school id is only attached when we have confirmed the Tenant row
       * still exists. A session issued before a database restore can name a
       * school that is gone; connecting that id is the same P2025.
       */
      const tenantCandidates = [
        student.tenantId,
        student.branch?.tenantId,
        student.user?.tenantId,
        gate.session.user.tenantId,
      ].filter((id): id is string => Boolean(id));
      let liveTenantId: string | undefined;
      for (const candidate of tenantCandidates) {
        const liveTenant = await prisma.tenant.findUnique({
          where: { id: candidate },
          select: { id: true },
        });
        if (liveTenant) {
          liveTenantId = liveTenant.id;
          break;
        }
      }
      const stampTenant = Boolean(student.profile && !student.profile.tenantId && liveTenantId);
      await guardedPrisma.studentProfile.upsert({
        where: { studentId },
        create: { studentId, ...(liveTenantId ? { tenantId: liveTenantId } : {}), ...merged },
        update: { ...merged, ...(stampTenant ? { tenantId: liveTenantId } : {}) },
      });
    }

    /**
     * The tutor moves through the shared pairing helper rather than being one
     * more column in the update above, so that changing a tutor from this form
     * notifies the student and the tutor exactly as it does from the tutor's
     * own screen. It runs after the rest: the notification tells the tutor to
     * go and look at a roster, which should already be right when they do.
     */
    if (body.tutorId !== undefined) {
      const paired = await setStudentTutor({ studentId, lecturerId: tutorId });
      if (!paired.ok) {
        return NextResponse.json({ error: paired.error }, { status: paired.status });
      }
    }

    /**
     * Extra tutors. Runs after the primary pairing above so a co-tutor id that
     * was just promoted to primary is dropped from the list rather than
     * doubling the student up. The delivery-mode rule lives inside
     * `setStudentCoTutors`; the feature flag is this route's to check, and when
     * it is off we still let an empty list through so turning sharing off can
     * clean up whatever it left behind.
     *
     * ONE-TUTOR RESCUE EXCEPTION. With the flag off, a hybrid student can still
     * land with only half a teaching team — the auto-assign fail-safe finds
     * their campus tutor but has nowhere to put the online one (see
     * lib/tutor-auto-assign.ts). Rather than force a school that has
     * deliberately kept "one tutor per student" off to flip that policy for
     * everyone just to patch one signup, a single extra tutor is allowed
     * through by hand even with the flag off. Two or more still requires the
     * flag — that's real multi-tutor rostering, not a one-off patch.
     */
    if (coTutorIds !== undefined) {
      const features = await featuresForCurrentTenant();
      const rescueOverride = !features.roster.sharedStudents && coTutorIds.length <= 1;
      if (!features.roster.sharedStudents && !rescueOverride) {
        return NextResponse.json(
          { error: "Sharing a student across tutors is not enabled for this school." },
          { status: 400 },
        );
      }
      const paired = await setStudentCoTutors({
        studentId,
        lecturerIds: features.roster.sharedStudents || rescueOverride ? coTutorIds : [],
        assignedById: gate.session.user.id,
      });
      if (!paired.ok) {
        return NextResponse.json({ error: paired.error }, { status: paired.status });
      }
    }

    // Let the student know their standing changed from "paid in full" to a
    // balance owing — only fires when the conversion actually did that.
    if (travelPackageReconcile) {
      try {
        await travelPackagePartPaymentNotice(travelPackageReconcile);
      } catch (noticeError) {
        console.error("Travel Package part-payment notice failed", { studentId, noticeError });
      }
    }

    return NextResponse.json({
      success: true,
      ...(levelSyncWarning ? { levelSyncWarning } : {}),
      ...(travelPackageReconcile ? { travelPackage: travelPackageReconcile } : {}),
      ...(pathwayReprice ? { pathwayReprice } : {}),
    });
  } catch (error) {
    return NextResponse.json({ error: "Unable to update student", detail: error instanceof Error ? error.message : "Unknown" }, { status: 500 });
  }
}

/**
 * Does this student belong to the acting admin's tenant?
 *
 * A student is owned by the tenant when ANY of their tenant anchors match — the
 * student row's own `tenantId`, their branch's, or their user account's. The
 * three can disagree: imported and SQLite-era students have no branch at all
 * (`branch` is null), so a branch-only check — which this handler used to do —
 * treated every one of them as foreign and 404'd. The GET query already reads
 * them via the `user.tenantId` arm of its OR; delete has to see the same set.
 */
function ownedByTenant(
  student: { tenantId?: string | null; branch?: { tenantId: string | null } | null; user?: { tenantId: string | null } | null },
  tenantId: string | null | undefined,
): boolean {
  if (!tenantId) return true;
  return (
    student.tenantId === tenantId ||
    student.branch?.tenantId === tenantId ||
    student.user?.tenantId === tenantId
  );
}

export async function DELETE(request: Request) {
  const gate = await requireCapability("students");
  if (!gate.ok) return gate.response;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const tenantId = gate.session.user.tenantId ?? null;

  // ---------------------------------------------------------------------------
  // "Reset roster" — soft-delete every student that matches the current view.
  //
  // This is the switchover tool: pilot data out, real students in. It stays
  // super-admin only and needs its own confirmation phrase so it can never be
  // reached by the ordinary row/multi-row delete below. Everything it removes
  // is restorable from the audit trail (see src/lib/prisma-guard.ts).
  // ---------------------------------------------------------------------------
  if (body.scope === "all") {
    if (gate.admin.adminRole !== "super") {
      return NextResponse.json({ error: "Only a super admin can reset the roster" }, { status: 403 });
    }
    if (body.confirmation !== "RESET STUDENTS") {
      return NextResponse.json({ error: "Confirmation phrase RESET STUDENTS is required" }, { status: 400 });
    }

    const filters = (body.filters ?? {}) as Record<string, unknown>;
    const resetWhere: any = {};
    if (typeof filters.branchId === "string" && filters.branchId) resetWhere.branchId = filters.branchId;
    if (typeof filters.level === "string" && filters.level) resetWhere.level = filters.level;
    if (typeof filters.status === "string" && filters.status) resetWhere.status = filters.status;

    // Same tenant fence as GET: match on branch OR user OR the student's own
    // tenant column, so no-branch students are in scope.
    if (tenantId) {
      resetWhere.OR = [
        { tenantId },
        { branch: { tenantId } },
        { user: { tenantId } },
      ];
    }

    // A branch-scoped admin can only clear their own branches, whatever filter
    // they pass — mirrors the GET route.
    const allowedBranchIds = scopedBranchIds(gate.admin);
    if (allowedBranchIds) {
      resetWhere.branchId = resetWhere.branchId
        ? (allowedBranchIds.includes(resetWhere.branchId) ? resetWhere.branchId : "__no-branch-access__")
        : { in: allowedBranchIds };
    }

    try {
      const targets = await prisma.student.findMany({
        where: resetWhere,
        select: { id: true, userId: true, user: { select: { role: true, adminRole: true } } },
      });
      if (targets.length === 0) {
        return NextResponse.json({ success: true, deleted: 0 });
      }

      // Chunks of 150 keep each statement under the guard's 200-row
      // blast-radius cap (src/lib/prisma-guard.ts), so no unscoped-write
      // escape hatch is needed and every chunk still lands a restorable audit
      // row attributed to the real admin.
      //
      // Session rows are deliberately left alone here: once the User is
      // soft-deleted the auth lookup returns null (the guard hides deleted
      // rows), so any live session is already inert — and a `session.deleteMany`
      // over 150 users is the one statement whose row count we cannot bound
      // ahead of the blast-radius check.
      const CHUNK = 150;
      let deleted = 0;
      for (let i = 0; i < targets.length; i += CHUNK) {
        const slice = targets.slice(i, i + CHUNK);
        const studentIdChunk = slice.map((s) => s.id);
        // Only take down the login when it is genuinely a student-only account.
        // A staff member who also carries a Student row keeps their User — the
        // roster row is removed, the ability to sign in is not.
        const userIdChunk = slice
          .filter((s) => s.user && s.user.role === "STUDENT" && s.user.adminRole == null)
          .map((s) => s.userId);
        await prisma.student.deleteMany({ where: { id: { in: studentIdChunk } } });
        if (userIdChunk.length > 0) {
          await prisma.user.deleteMany({ where: { id: { in: userIdChunk } } });
        }
        deleted += slice.length;
      }
      return NextResponse.json({ success: true, deleted });
    } catch (error) {
      return NextResponse.json(
        { error: "Unable to reset the roster", detail: error instanceof Error ? error.message : "Unknown" },
        { status: 500 },
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Explicit one-or-many delete by id.
  // ---------------------------------------------------------------------------
  const studentIds: string[] = [];
  if (Array.isArray(body.studentIds)) {
    for (const id of body.studentIds as unknown[]) {
      if (typeof id === "string" && id.trim().length > 0) studentIds.push(id.trim());
    }
  } else if (typeof body.studentId === "string" && body.studentId.trim().length > 0) {
    studentIds.push(body.studentId.trim());
  }
  if (body.confirmation !== "DELETE STUDENTS") {
    return NextResponse.json({ error: "Confirmation phrase DELETE STUDENTS is required" }, { status: 400 });
  }
  if (studentIds.length === 0) {
    return NextResponse.json({ error: "At least one student ID is required" }, { status: 400 });
  }
  if (studentIds.length > 500) {
    return NextResponse.json({ error: "Delete at most 500 students at a time" }, { status: 400 });
  }

  try {
    const found = await prisma.student.findMany({
      where: { id: { in: studentIds } },
      select: {
        id: true,
        userId: true,
        tenantId: true,
        branch: { select: { tenantId: true } },
        user: { select: { tenantId: true, role: true, adminRole: true } },
      },
    });

    // A row that is missing (already deleted) or outside the tenant is skipped,
    // not fatal — one stale id in a 20-row selection used to 404 the whole
    // batch and nothing got removed.
    const deletable = found.filter((student) => ownedByTenant(student, tenantId));
    const deletableIds = new Set(deletable.map((s) => s.id));
    const skipped = studentIds.filter((id) => !deletableIds.has(id));

    if (deletable.length === 0) {
      return NextResponse.json(
        { error: found.length === 0 ? "Student not found" : "None of those students are in your tenant" },
        { status: 404 },
      );
    }

    const staffPreserved: string[] = [];
    for (const student of deletable) {
      // If the row is bound to a staff account — anything that is not a plain
      // student — remove the roster entry only. Deleting the User here is how a
      // super admin cleaning up test students soft-deleted their own login on
      // 2026-09-02. A missing `user` (already soft-deleted) is treated the same
      // conservative way: drop the Student row, leave the account alone.
      const isStudentOnly =
        student.user != null &&
        student.user.role === "STUDENT" &&
        student.user.adminRole == null;

      if (!isStudentOnly) {
        await prisma.student.delete({ where: { id: student.id } });
        staffPreserved.push(student.id);
        continue;
      }

      await prisma.session.deleteMany({ where: { userId: student.userId } });
      await prisma.student.delete({ where: { id: student.id } });
      await prisma.user.delete({ where: { id: student.userId } });
    }

    return NextResponse.json({
      success: true,
      deleted: deletable.length,
      skipped,
      ...(staffPreserved.length > 0 ? { staffPreserved } : {}),
    });
  } catch (error) {
    return NextResponse.json({ error: "Unable to delete student", detail: error instanceof Error ? error.message : "Unknown" }, { status: 500 });
  }
}
