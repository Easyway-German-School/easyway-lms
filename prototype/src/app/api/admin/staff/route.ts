import bcryptjs from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import {
  requireCapability,
  ADMIN_ROLES,
  ADMIN_ROLE_LABELS,
  CAPABILITIES,
  capabilitiesFor,
  capabilitiesForUser,
  normalizeAdminRole,
  parseBranchIds,
  parseOverrides,
  type AdminContext,
  type AdminRole,
  type Capability,
} from "@/lib/admin-roles";
import { tenantWhere } from "@/lib/auth";
import { currentTenantId } from "@/lib/tenant/context";
import { GROWTH_TITLES, GROWTH_TITLE_LABELS, normalizeGrowthTitle } from "@/lib/growth/titles";
import { generateTempPassword } from "@/lib/student-password";
import { sendAdminWelcomeEmail } from "@/lib/admin-welcome-email";

/**
 * Admin accounts: who they are, what they can reach, and how they get in.
 *
 * Gated on the `staff` capability, which only Super Admin holds — otherwise a
 * Secretary could promote themselves and the whole separation would be
 * decorative.
 *
 * WHAT WAS MISSING. This route could set an existing admin's sub-role and
 * nothing else. There was no way anywhere in the product to CREATE an admin,
 * change one's email, or reset a forgotten password — the only route to a new
 * secretary was writing a row into the database by hand, and a locked-out
 * admin stayed locked out. So POST creates, PATCH now also moves the name,
 * email and password, and DELETE steps somebody down to a plain account
 * rather than deleting a person who owns audit history.
 */

export const dynamic = "force-dynamic";

const MIN_PASSWORD = 8;

function badPassword(password: string): string | null {
  if (password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters`;
  return null;
}

function normaliseEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** Rejects "a@b" and "no-at-sign" without pretending to validate deliverability. */
function looksLikeEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

async function requireSuper() {
  return requireCapability("staff");
}

/**
 * Would this change leave nobody able to manage staff?
 *
 * Checked on the effective capability rather than the role name, now that a
 * Secretary can be handed `staff` by hand. If it ever returns true the change
 * is refused: there would be nobody left who could grant it back, including
 * whoever is making the change.
 */
async function wouldOrphanStaff(userId: string, keepsStaff: boolean): Promise<boolean> {
  if (keepsStaff) return false;
  const others = await prisma.user.findMany({
    where: { role: "ADMIN", NOT: { id: userId } },
    select: { adminRole: true, adminCapabilities: true },
  });
  return !others.some((other) =>
    capabilitiesForUser(other.adminRole, other.adminCapabilities).includes("staff"),
  );
}

export async function GET() {
  const auth = await requireSuper();
  if (!auth.ok) return auth.response;

  const admins = await prisma.user.findMany({
    where: { role: "ADMIN" },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      adminRole: true,
      adminCapabilities: true,
      adminBranchIds: true,
      growthTitle: true,
      createdAt: true,
      totpEnabledAt: true,
      adminLockedAt: true,
      adminLastSeenAt: true,
    },
  });

  // Fetched here, gated only on `staff`, rather than making the page call
  // /api/admin/branches itself — that route requires the `branches`
  // capability, which somebody holding `staff` (e.g. a secretary handed staff
  // management by hand) does not necessarily also have.
  const branches = await prisma.branch.findMany({
    where: tenantWhere(auth.session.user.tenantId),
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  return NextResponse.json({
    // Where these accounts actually sign in. The page shows it rather than
    // making somebody guess — admins do not use the student sign-in page and
    // there is nothing on it that says so.
    signInPath: "/auth/admin",
    admins: admins.map((a) => {
      const adminRole = normalizeAdminRole(a.adminRole);
      return {
        id: a.id,
        name: a.name,
        email: a.email,
        createdAt: a.createdAt,
        // Possession of a secret is not enrolment; the confirmed date is.
        mfaEnabled: Boolean(a.totpEnabledAt),
        locked: Boolean(a.adminLockedAt),
        lastSeenAt: a.adminLastSeenAt,
        online: Boolean(a.adminLastSeenAt && a.adminLastSeenAt.getTime() > Date.now() - 90_000),
        adminRole,
        label: ADMIN_ROLE_LABELS[adminRole],
        // What the preset gives them, what they actually have, and the diff
        // between the two — the page needs all three to draw the tick boxes
        // and mark which ones were set by hand.
        presetCapabilities: capabilitiesFor(adminRole),
        capabilities: capabilitiesForUser(adminRole, a.adminCapabilities),
        overrides: parseOverrides(a.adminCapabilities),
        // Null means every branch — the default, and what every admin had
        // before branch scoping existed.
        branchIds: parseBranchIds(a.adminBranchIds),
        // Only meaningful when adminRole is "growth" — see schema.prisma's
        // comment on User.growthTitle. Still computed for everyone so the
        // page never has to special-case a missing field.
        growthTitle: adminRole === "growth" ? normalizeGrowthTitle(a.growthTitle) : null,
      };
    }),
    roles: ADMIN_ROLES.map((r) => ({
      value: r,
      label: ADMIN_ROLE_LABELS[r],
      capabilities: capabilitiesFor(r),
    })),
    allCapabilities: CAPABILITIES.map((value) => ({ value, label: CAPABILITY_LABELS[value] })),
    // Only meaningful once adminRole is "growth" — the page shows this
    // picker only then.
    growthTitles: GROWTH_TITLES.map((value) => ({ value, label: GROWTH_TITLE_LABELS[value] })),
    branches,
  });
}

/** Plain English for the office; the capability tokens mean nothing to them. */
const CAPABILITY_LABELS: Record<Capability, string> = {
  students: "Students - enrol, edit, move, graduate",
  enrolment: "Record a student's cash / transfer payment and unlock their classes (no fee book)",
  contact: "Student contact details - phone and email in the assistant's cohort export",
  attendance: "Attendance registers",
  classes: "Class coordination - timetables, sittings, postponements",
  exams: "Exams and exam registrations",
  payments: "Fees, invoices and the payment dashboard (super admin)",
  materials: "Course materials",
  community: "Community moderation",
  emails: "Bulk email and notifications",
  reports: "Reports and exports",
  branches: "Branches",
  staff: "Staff - invite tutors, set admin roles",
  integrations: "Integrations",
  security: "Security & recovery - the activity trail, restoring deleted records (super admin)",
  work_drive: "Work Drive - staff file store, workspaces and sharing",
  events: "Staff calendar, events and webinars",
  payroll: "Tutor payroll - pay rates and payout records (super admin)",
  growth: "Growth Desk - sales pipeline, daily task queue, own commission entries",
  influencer: "Influencer Program - own promo code, sign-ups and payout ledger",
};

/**
 * POST — create an admin account.
 *
 * The password is set here and echoed back exactly once so it can be handed
 * over; it is stored as a bcrypt hash and is never readable again, which is
 * why the reset below replaces rather than reveals.
 */
export async function POST(req: NextRequest) {
  const auth = await requireSuper();
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = normaliseEmail(body.email);
    // Blank is now the normal case: a generated password goes out in the
    // welcome email instead of a super admin having to type one and relay it
    // by hand. Typing one is still allowed for whoever prefers that.
    const requestedPassword = typeof body.password === "string" ? body.password : "";
    const password = requestedPassword.trim() ? requestedPassword : generateTempPassword();
    const adminRole = normalizeAdminRole(
      typeof body.adminRole === "string" ? body.adminRole : "secretary",
    );
    const growthTitle = adminRole === "growth" ? normalizeGrowthTitle(body.growthTitle) : null;

    if (!name || !email) {
      return NextResponse.json({ error: "Name and email are required" }, { status: 400 });
    }
    if (!looksLikeEmail(email)) {
      return NextResponse.json({ error: "That does not look like an email address" }, { status: 400 });
    }
    // Creating an "influencer" account here, without a code, is exactly how
    // a partner ends up with a dashboard and no link to show for it — see
    // the Rentsmiths/Tope incident (2026-12-04): an admin added him here
    // instead of through /admin/influencer-program, which links the account
    // to a promo code in the same transaction. Refuse at creation; editing
    // an existing account (including one already stuck in this state) is
    // untouched below.
    if (adminRole === "influencer") {
      return NextResponse.json(
        { error: "Add partners from Growth Desk → Influencer Program, not here — that page links the account to a promo code in one step." },
        { status: 400 },
      );
    }
    if (requestedPassword.trim()) {
      const weak = badPassword(password);
      if (weak) return NextResponse.json({ error: weak }, { status: 400 });
    }

    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, role: true },
    });
    if (existing) {
      // Naming the conflict is the difference between a super admin fixing it
      // in ten seconds and one filing a bug.
      return NextResponse.json(
        {
          error:
            String(existing.role).toLowerCase() === "admin"
              ? "That email is already an admin account."
              : `That email already belongs to a ${String(existing.role).toLowerCase()} account. Use a different address.`,
        },
        { status: 409 },
      );
    }

    const created = await prisma.user.create({
      data: {
        name,
        email,
        password: await bcryptjs.hash(password, 10),
        role: "ADMIN",
        adminRole,
        growthTitle,
        // User is a global model — the isolation extension does not stamp
        // tenantId on a top-level create, only on relations nested inside
        // one. Without this, every staff account made here landed owned by
        // nobody (see src/lib/tenant/extension.ts).
        tenantId: currentTenantId(),
      },
      select: { id: true, name: true, email: true, createdAt: true },
    });

    let welcomeEmailStatus: "queued" | "suppressed" | "failed" = "failed";
    try {
      const welcomeEmail = await sendAdminWelcomeEmail({
        name,
        email,
        temporaryPassword: password,
        roleLabel: ADMIN_ROLE_LABELS[adminRole],
      });
      welcomeEmailStatus = welcomeEmail.status === "suppressed" ? "suppressed" : "queued";
    } catch (error) {
      console.error("Admin account was created, but its welcome email could not be queued:", { email, error });
    }

    return NextResponse.json(
      {
        admin: {
          ...created,
          adminRole,
          label: ADMIN_ROLE_LABELS[adminRole],
          presetCapabilities: capabilitiesFor(adminRole),
          capabilities: capabilitiesFor(adminRole),
          overrides: { grant: [], revoke: [] },
          branchIds: null,
          mfaEnabled: false,
          growthTitle,
        },
        welcomeEmailStatus,
        // Only echoed back when the email could not be queued — otherwise it
        // was never stored in the clear and there is nothing left to hand
        // over, same as the tutor-invite flow.
        ...(welcomeEmailStatus === "queued" ? {} : { password }),
        signInPath: "/auth/admin",
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Admin staff POST failed:", error);
    return NextResponse.json({ error: "Unable to create that admin" }, { status: 500 });
  }
}

/**
 * DELETE — step an admin down to a plain account.
 *
 * Not a row deletion. An admin owns audit-trail entries, notifications and
 * anything else keyed to their id, and removing the user makes that history
 * unreadable. Demoting to STUDENT closes every admin route to them while
 * leaving the record of what they did intact.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireSuper();
  if (!auth.ok) return auth.response;

  const userId = req.nextUrl.searchParams.get("userId") ?? "";
  if (!userId) return NextResponse.json({ error: "userId is required" }, { status: 400 });

  if (userId === auth.admin?.userId) {
    return NextResponse.json(
      { error: "You cannot revoke your own admin access." },
      { status: 409 },
    );
  }

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, name: true, email: true },
  });
  if (!target || String(target.role).toLowerCase() !== "admin") {
    return NextResponse.json({ error: "That user is not an admin" }, { status: 404 });
  }

  if (await wouldOrphanStaff(userId, false)) {
    return NextResponse.json(
      { error: "This is the only admin who can manage staff. Give someone else that access first." },
      { status: 409 },
    );
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      role: "STUDENT",
      adminRole: null,
      adminCapabilities: Prisma.DbNull,
      adminBranchIds: Prisma.DbNull,
    },
  });

  return NextResponse.json({ success: true, revoked: target.email });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuper();
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const userId = typeof body.userId === "string" ? body.userId : "";
    // Any field may be sent alone: change the preset, tick a box, rename them,
    // move their email, reset their password, or several at once.
    const adminRole = typeof body.adminRole === "string" ? body.adminRole : null;
    const capabilities = Array.isArray(body.capabilities)
      ? (body.capabilities as unknown[]).filter((c): c is Capability =>
          (CAPABILITIES as readonly string[]).includes(String(c)),
        )
      : null;
    const name = typeof body.name === "string" ? body.name.trim() : null;
    const email = body.email === undefined ? null : normaliseEmail(body.email);
    // A (re)send of the welcome email: picks up an explicit password if one
    // was sent alongside it, otherwise generates one, same as account
    // creation. This is the fix for an admin created before the welcome email
    // existed, or whose first one never arrived — one click instead of typing
    // and relaying a password by hand.
    const sendLoginEmail = body.sendLoginEmail === true;
    const password = typeof body.password === "string" ? body.password : sendLoginEmail ? generateTempPassword() : null;
    const lockProvided = typeof body.locked === "boolean";
    const growthTitleProvided = Object.prototype.hasOwnProperty.call(body, "growthTitle");
    // Distinguished from "not sent" (leave alone) rather than folded into a
    // plain array check, because the way to LIFT a restriction is to send an
    // empty array, and that has to be tellable apart from the field being
    // absent entirely.
    const branchIdsProvided = Object.prototype.hasOwnProperty.call(body, "branchIds");
    const requestedBranchIds = branchIdsProvided && Array.isArray(body.branchIds)
      ? (body.branchIds as unknown[]).filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];

    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }
    if (
      !adminRole &&
      !capabilities &&
      name === null &&
      email === null &&
      password === null &&
      !branchIdsProvided &&
      !lockProvided &&
      !growthTitleProvided
    ) {
      return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
    }
    if (adminRole && !(ADMIN_ROLES as readonly string[]).includes(adminRole)) {
      return NextResponse.json({ error: "Unknown admin role" }, { status: 400 });
    }

    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, adminRole: true, adminCapabilities: true, email: true, growthTitle: true },
    });
    if (!target || String(target.role).toLowerCase() !== "admin") {
      return NextResponse.json({ error: "That user is not an admin" }, { status: 404 });
    }

    if (lockProvided) {
      if (userId === auth.admin?.userId) {
        return NextResponse.json({ error: "You cannot lock your own admin account." }, { status: 409 });
      }
      await prisma.user.update({
        where: { id: userId },
        data: { adminLockedAt: body.locked ? new Date() : null },
      });
      if (body.locked) {
        await prisma.session.deleteMany({ where: { userId } });
      }
    }

    // Only branches that actually exist, in this tenant, make the cut — a
    // stale id (a removed branch, or a typo from a hand-built request) is
    // dropped silently rather than stored and later dereferenced into
    // nothing.
    let validatedBranchIds: string[] = [];
    if (branchIdsProvided && requestedBranchIds.length > 0) {
      const found = await prisma.branch.findMany({
        where: { id: { in: requestedBranchIds }, ...tenantWhere(auth.session.user.tenantId) },
        select: { id: true },
      });
      validatedBranchIds = found.map((b) => b.id);
    }

    /* ---------------------------------------------------------- account */

    const account: Prisma.UserUpdateInput = {};

    if (name !== null) {
      if (!name) return NextResponse.json({ error: "A name cannot be empty" }, { status: 400 });
      account.name = name;
    }

    if (email !== null && email !== target.email) {
      if (!looksLikeEmail(email)) {
        return NextResponse.json({ error: "That does not look like an email address" }, { status: 400 });
      }
      const clash = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (clash && clash.id !== userId) {
        return NextResponse.json({ error: "Another account already uses that email" }, { status: 409 });
      }
      account.email = email;
    }

    if (password !== null) {
      const weak = badPassword(password);
      if (weak) return NextResponse.json({ error: weak }, { status: 400 });
      account.password = await bcryptjs.hash(password, 10);
      // A password set by a super admin is a known password, so the account is
      // claimed — it is not one of the placeholder accounts an exam booking
      // creates, whose claim link must stay open.
      account.passwordClaimed = true;
    }

    const nextRole = normalizeAdminRole(adminRole ?? target.adminRole);
    const preset = capabilitiesFor(nextRole);

    // Cleared outright the moment the role moves off "growth" — a stale
    // title sitting on a secretary account would be confusing and means
    // nothing. Within "growth", an explicit send wins; otherwise keep what
    // was there (defaulting to "rep" the same way the dashboard does).
    const nextGrowthTitle =
      nextRole !== "growth"
        ? null
        : growthTitleProvided
          ? normalizeGrowthTitle(body.growthTitle)
          : normalizeGrowthTitle(target.growthTitle);

    // The tick boxes are stored as a diff against the preset, so widening a
    // preset later still reaches the people who were adjusted by hand.
    const overrides = capabilities
      ? {
          grant: capabilities.filter((c) => !preset.includes(c)),
          revoke: preset.filter((c) => !capabilities.includes(c)),
        }
      : parseOverrides(target.adminCapabilities);

    const effective = capabilitiesForUser(nextRole, overrides);

    // Refuse to remove the last person who can manage staff. There would be
    // nobody left who could grant it back, including whoever is making the
    // change.
    if (await wouldOrphanStaff(userId, effective.includes("staff"))) {
      return NextResponse.json(
        { error: "This is the only admin who can manage staff. Give someone else that access first." },
        { status: 409 },
      );
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...account,
        adminRole: nextRole as AdminRole,
        growthTitle: nextGrowthTitle,
        // An empty diff is stored as null, which reads as "just the preset".
        adminCapabilities:
          overrides.grant.length === 0 && overrides.revoke.length === 0 ? Prisma.DbNull : overrides,
        // Only touched when the request actually sent branchIds; an empty
        // selection clears the restriction rather than locking the person out
        // of every branch.
        ...(branchIdsProvided
          ? { adminBranchIds: validatedBranchIds.length > 0 ? validatedBranchIds : Prisma.DbNull }
          : {}),
      },
      select: { id: true, name: true, email: true, totpEnabledAt: true, adminBranchIds: true },
    });

    let welcomeEmailStatus: "queued" | "suppressed" | "failed" | null = null;
    if (sendLoginEmail) {
      welcomeEmailStatus = "failed";
      try {
        const welcomeEmail = await sendAdminWelcomeEmail({
          name: updated.name ?? "",
          email: updated.email,
          temporaryPassword: password!,
          roleLabel: ADMIN_ROLE_LABELS[nextRole],
        });
        welcomeEmailStatus = welcomeEmail.status === "suppressed" ? "suppressed" : "queued";
      } catch (error) {
        console.error("Login email could not be queued:", { email: updated.email, error });
      }
    }

    return NextResponse.json({
      admin: {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        mfaEnabled: Boolean(updated.totpEnabledAt),
        adminRole: nextRole,
        label: ADMIN_ROLE_LABELS[nextRole],
        presetCapabilities: preset,
        capabilities: effective,
        overrides,
        branchIds: parseBranchIds(updated.adminBranchIds),
        growthTitle: nextGrowthTitle,
      },
      // Told back so the page can say "they must sign in again with this",
      // rather than the super admin having to remember what they typed.
      passwordChanged: password !== null,
      welcomeEmailStatus,
      // Only handed back when there's no email to carry it — mirrors the
      // create flow.
      ...(sendLoginEmail && welcomeEmailStatus !== "queued" ? { password } : {}),
    });
  } catch (error) {
    console.error("Admin staff PATCH failed:", error);
    return NextResponse.json({ error: "Unable to update that admin" }, { status: 500 });
  }
}
