"use client";

export const dynamic = "force-dynamic";

import { useCallback, useEffect, useState } from "react";
import AdminShell from "@/components/AdminShell";
import {
  AlertIcon,
  CheckIcon,
  KeyIcon,
  MailIcon,
  ShieldIcon,
  TrashIcon,
  UserPlusIcon,
} from "@/components/icons";

/**
 * Admin accounts: who is in the office, how they sign in, and what each of
 * them can open.
 *
 * The three presets are a starting point, not a cage. Every office ends up
 * with somebody who is a Secretary except that they also handle the fee book,
 * and the choice used to be to promote them to Super Admin — which also hands
 * them the power to change everyone else's access — or to say no. So the
 * preset sets the tick boxes and the tick boxes can then be changed. What is
 * stored is the difference from the preset, which means widening a preset
 * later still reaches the people who were adjusted by hand.
 *
 * WHAT THIS PAGE COULD NOT DO BEFORE: create an account, change an email, or
 * reset a password. All three now live here, because all three were otherwise
 * impossible anywhere in the product — a new secretary meant a hand-written
 * database row and a locked-out one stayed locked out.
 */

type Admin = {
  id: string;
  name: string | null;
  email: string;
  adminRole: string;
  label: string;
  mfaEnabled: boolean;
  locked: boolean;
  online: boolean;
  lastSeenAt: string | null;
  presetCapabilities: string[];
  capabilities: string[];
  overrides: { grant: string[]; revoke: string[] };
  // Null means every branch — the default, and what every admin has until a
  // super admin deliberately narrows it below.
  branchIds: string[] | null;
  // Only meaningful when adminRole is "growth" — which dashboard this
  // person lands on. See src/lib/growth/titles.ts.
  growthTitle: string | null;
};

type RoleOption = { value: string; label: string; capabilities: string[] };
type CapabilityOption = { value: string; label: string };
type BranchOption = { id: string; name: string };
type GrowthTitleOption = { value: string; label: string };

const ROLE_SUMMARY: Record<string, string> = {
  super: "Everything, including who else is an admin.",
  secretary: "Students, attendance, exams, materials and branches. No money.",
  accountant: "The fee book: payments, receivables and reports. No student records.",
  // Was "Payments, community, …", which had been wrong since payments was
  // pulled back to the people whose job is the money.
  data_comm: "Community, emails, reports and integrations. No money.",
  // The help desk. Everything about looking after a student who got in touch —
  // their file, enquiries, attendance and class questions — plus recording a
  // payment they made so their classes open. No fee book, no reports, no setup.
  support: "Student help desk: student files, enquiries, attendance, and recording a payment to unlock classes. No fee book.",
  growth: "The sales pipeline, daily task queue, partners and fund requests. Pick a job below for the right dashboard.",
  // An external partner's own view of their referral code and earnings —
  // influencers, travel agents and Easyway ambassadors all use this same
  // restricted role. Create them from /admin/influencer-program instead of
  // here: that page links the account to a promo code in one step, which
  // this form alone cannot do.
  influencer: "An external partner's own dashboard — their code, sign-ups and earnings. No student records, no other partner's figures. Add partners from Growth Desk → Influencer Program, not here.",
};

export default function AdminStaffPage() {
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [allCapabilities, setAllCapabilities] = useState<CapabilityOption[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [growthTitles, setGrowthTitles] = useState<GrowthTitleOption[]>([]);
  const [signInPath, setSignInPath] = useState("/auth/admin");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // Whether the "restrict to specific branches" box is ticked open, per admin
  // id. Falls back to whether a restriction already exists, so opening a
  // freshly loaded person shows the right state without an explicit entry
  // here — this only overrides that once someone actually clicks the box.
  const [branchRestrictOpen, setBranchRestrictOpen] = useState<Record<string, boolean>>({});

  // Creating
  const [showNew, setShowNew] = useState(false);
  const [draft, setDraft] = useState({ name: "", email: "", password: "", adminRole: "secretary", growthTitle: "rep" });
  const [creating, setCreating] = useState(false);
  const [handover, setHandover] = useState<{ email: string; password: string | null; emailed: boolean } | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);

  // Editing one account's details
  const [account, setAccount] = useState({ name: "", email: "", password: "" });

  // Changing my own password
  const [showMine, setShowMine] = useState(false);
  const [mine, setMine] = useState({ currentPassword: "", newPassword: "" });
  const [mineState, setMineState] = useState<{ busy: boolean; message: string; ok: boolean }>({
    busy: false,
    message: "",
    ok: false,
  });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/staff", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Unable to load admins");
      setAdmins(data.admins ?? []);
      setRoles(data.roles ?? []);
      setAllCapabilities(data.allCapabilities ?? []);
      setBranches(data.branches ?? []);
      setGrowthTitles(data.growthTitles ?? []);
      if (data.signInPath) setSignInPath(data.signInPath);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const heartbeat = () => {
      void fetch("/api/admin/staff/presence", { method: "POST" });
    };
    heartbeat();
    const timer = window.setInterval(heartbeat, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  async function save(
    userId: string,
    patch: {
      adminRole?: string;
      capabilities?: string[];
      name?: string;
      email?: string;
      password?: string;
      // Sending [] clears the restriction (every branch); omit the field
      // entirely to leave it untouched.
      branchIds?: string[];
      locked?: boolean;
      growthTitle?: string;
    },
  ) {
    setSavingId(userId);
    setSaved(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not update");
      await load();
      setError("");
      setSaved(userId);
      window.setTimeout(() => setSaved(null), 2500);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update");
      return false;
    } finally {
      setSavingId(null);
    }
  }

  async function create() {
    setCreating(true);
    setHandover(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not create that admin");
      // The password is shown here only when the welcome email could not be
      // queued — otherwise it went out by email and the server never hands it
      // back at all.
      setHandover({
        email: data.admin.email,
        password: data.password ?? null,
        emailed: data.welcomeEmailStatus === "queued",
      });
      setDraft({ name: "", email: "", password: "", adminRole: "secretary", growthTitle: "rep" });
      setShowNew(false);
      setError("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create that admin");
    } finally {
      setCreating(false);
    }
  }

  async function revoke(admin: Admin) {
    const sure = window.confirm(
      `Remove admin access for ${admin.name ?? admin.email}?\n\n` +
        "Their account stays, and so does everything they did — they simply " +
        "stop being able to open the admin area. You can make them an admin " +
        "again later.",
    );
    if (!sure) return;

    setSavingId(admin.id);
    try {
      const res = await fetch(`/api/admin/staff?userId=${encodeURIComponent(admin.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not revoke that access");
      setError("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revoke that access");
    } finally {
      setSavingId(null);
    }
  }

  async function toggleLock(admin: Admin) {
    const action = admin.locked ? "unlock" : "lock out";
    if (!window.confirm(`${action[0].toUpperCase()}${action.slice(1)} ${admin.name ?? admin.email}?`)) return;
    await save(admin.id, { locked: !admin.locked });
  }

  /** Sets a fresh password and emails it with a sign-in link — for an admin who never got the welcome email, or lost it. */
  async function sendLoginEmail(admin: Admin) {
    if (
      !window.confirm(
        `Send ${admin.name ?? admin.email} a new login email?\n\nThis replaces their current password with a new generated one.`,
      )
    )
      return;
    setSavingId(admin.id);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: admin.id, sendLoginEmail: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not send the login email");
      setError("");
      if (data.welcomeEmailStatus === "queued") {
        setEmailNotice(`Login email sent to ${admin.email}.`);
      } else if (data.password) {
        setEmailNotice(`Could not send the email — new password for ${admin.email}: ${data.password}`);
      } else {
        setEmailNotice(`Could not send the login email to ${admin.email}.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the login email");
    } finally {
      setSavingId(null);
    }
  }

  async function changeMyPassword() {
    setMineState({ busy: true, message: "", ok: false });
    try {
      const res = await fetch("/api/admin/me/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(mine),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not change your password");
      setMine({ currentPassword: "", newPassword: "" });
      setMineState({ busy: false, message: "Password changed. Use it next time you sign in.", ok: true });
    } catch (e) {
      setMineState({
        busy: false,
        message: e instanceof Error ? e.message : "Could not change your password",
        ok: false,
      });
    }
  }

  /** Ticking a box sends the whole intended list; the route works out the diff. */
  function toggleCapability(admin: Admin, capability: string) {
    const next = admin.capabilities.includes(capability)
      ? admin.capabilities.filter((c) => c !== capability)
      : [...admin.capabilities, capability];
    void save(admin.id, { capabilities: next });
  }

  /**
   * Opens or closes the branch checklist for this person. Switching it off
   * clears any restriction immediately — leaving stale picks stored but
   * hidden would mean the access and the screen disagree about what is
   * actually in effect.
   */
  function toggleBranchRestriction(admin: Admin) {
    const isOpen = branchRestrictOpen[admin.id] ?? admin.branchIds !== null;
    const next = !isOpen;
    setBranchRestrictOpen((prev) => ({ ...prev, [admin.id]: next }));
    if (!next && admin.branchIds !== null) {
      void save(admin.id, { branchIds: [] });
    }
  }

  function toggleBranch(admin: Admin, branchId: string) {
    const current = admin.branchIds ?? [];
    const next = current.includes(branchId)
      ? current.filter((id) => id !== branchId)
      : [...current, branchId];
    void save(admin.id, { branchIds: next });
  }

  function startEditing(admin: Admin) {
    setEditing(admin.id);
    setExpanded(null);
    setAccount({ name: admin.name ?? "", email: admin.email, password: "" });
  }

  return (
    <AdminShell>
      {/* min-w-0 so a long email can never widen the shell on a phone. */}
      <div className="min-w-0">
        <div className="mb-5 flex items-start gap-3 sm:mb-6 sm:gap-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--accent)]/10 text-[var(--accent)] sm:h-12 sm:w-12">
            <ShieldIcon className="h-5 w-5 sm:h-6 sm:w-6" />
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-bold sm:text-3xl">Admin accounts</h1>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Who works in the office, how they sign in, and which parts of the system each of them
              can open.
            </p>
          </div>
        </div>

        {/* ---- How they sign in -----------------------------------------
            The single most-asked question about these accounts, answered on
            the page that creates them rather than in somebody's head. */}
        <div className="mb-5 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent)]/5 p-4">
          <p className="flex items-center gap-2 text-sm font-bold text-[var(--foreground)]">
            <KeyIcon className="h-4 w-4 shrink-0" />
            How admins sign in
          </p>
          <p className="mt-1.5 text-sm leading-6 text-[var(--muted)]">
            Everyone below signs in at{" "}
            <code className="rounded bg-[var(--surface)] px-1.5 py-0.5 font-mono text-xs font-semibold text-[var(--foreground)]">
              {signInPath}
            </code>{" "}
            with the email and password set here — not the student sign-in page. Whatever role they
            hold, that is the same door; the role decides what they see once inside.
          </p>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded-2xl bg-red-500/10 p-4 text-sm font-medium text-red-700">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0">{error}</span>
          </div>
        )}

        {/* ---- The password just set, shown once -------------------------- */}
        {handover && (
          <div className="mb-4 rounded-2xl border border-emerald-300 bg-emerald-50 p-4">
            <p className="flex items-center gap-2 text-sm font-bold text-emerald-900">
              <CheckIcon className="h-4 w-4 shrink-0" /> Account created
            </p>
            <p className="mt-1.5 text-sm text-emerald-800">
              {handover.emailed
                ? `A login email with their password and a sign-in link already went out to ${handover.email}. Nothing more to hand over.`
                : "The welcome email could not be sent — hand these over yourself. The password is stored scrambled and cannot be shown again; if it is lost, reset it from this page."}
            </p>
            {!handover.emailed && (
              <dl className="mt-3 space-y-1.5 break-all font-mono text-sm text-emerald-950">
                <div>
                  <dt className="inline font-sans text-xs font-semibold uppercase">Email: </dt>
                  <dd className="inline">{handover.email}</dd>
                </div>
                <div>
                  <dt className="inline font-sans text-xs font-semibold uppercase">Password: </dt>
                  <dd className="inline">{handover.password}</dd>
                </div>
              </dl>
            )}
            <button
              onClick={() => setHandover(null)}
              className="mt-3 rounded-full border border-emerald-300 bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-emerald-800"
            >
              {handover.emailed ? "Done" : "I have written it down"}
            </button>
          </div>
        )}

        {emailNotice && (
          <div className="mb-4 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-800">
            {emailNotice}
            <button
              onClick={() => setEmailNotice(null)}
              className="ml-3 rounded-full border border-emerald-300 bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-emerald-800"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* ---- Actions --------------------------------------------------- */}
        <div className="mb-5 flex flex-col gap-2.5 sm:flex-row">
          <button
            onClick={() => {
              setShowNew((current) => !current);
              setShowMine(false);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-110"
          >
            <UserPlusIcon className="h-4 w-4" />
            {showNew ? "Cancel" : "Add an admin"}
          </button>
          <button
            onClick={() => {
              setShowMine((current) => !current);
              setShowNew(false);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--muted)] transition hover:bg-[var(--surface-alt)]"
          >
            <KeyIcon className="h-4 w-4" />
            Change my own password
          </button>
        </div>

        {/* ---- New admin ------------------------------------------------- */}
        {showNew && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
            className="mb-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
          >
            <h2 className="text-sm font-bold text-[var(--foreground)]">New admin account</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Full name">
                <input
                  required
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                  placeholder="Ada Okafor"
                />
              </Field>
              <Field label="Email — this is their username">
                <input
                  required
                  type="email"
                  autoComplete="off"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                  placeholder="ada@easywayacademy.com"
                />
              </Field>
              <Field label="Password — leave blank to generate one and email it to them">
                <input
                  minLength={8}
                  type="text"
                  autoComplete="new-password"
                  value={draft.password}
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 font-mono text-sm"
                  placeholder="Auto-generated and emailed if left blank"
                />
              </Field>
              <Field label="Role">
                <select
                  value={draft.adminRole}
                  onChange={(e) => setDraft({ ...draft, adminRole: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                >
                  {/* "influencer" is excluded here — a new partner account made from
                      this form has no promo code attached, so their dashboard has
                      nothing to show them (see the Rentsmiths/Tope incident, 2026-12-04).
                      Add partners from Growth Desk → Influencer Program instead, which
                      creates the account and the code together. */}
                  {roles
                    .filter((r) => r.value !== "influencer")
                    .map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                </select>
              </Field>
              {draft.adminRole === "growth" && (
                <Field label="Growth Desk job">
                  <select
                    value={draft.growthTitle}
                    onChange={(e) => setDraft({ ...draft, growthTitle: e.target.value })}
                    className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                  >
                    {growthTitles.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>

            <p className="mt-2.5 text-xs text-[var(--muted)]">
              {ROLE_SUMMARY[draft.adminRole]} You can adjust exactly what they reach once the
              account exists.
            </p>

            <button
              type="submit"
              disabled={creating}
              className="mt-4 w-full rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60 sm:w-auto"
            >
              {creating ? "Creating…" : "Create account"}
            </button>
          </form>
        )}

        {/* ---- My own password ------------------------------------------- */}
        {showMine && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void changeMyPassword();
            }}
            className="mb-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
          >
            <h2 className="text-sm font-bold text-[var(--foreground)]">Change my password</h2>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Your current password is required — a session left open on a shared machine should not
              be enough to change it.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Current password">
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={mine.currentPassword}
                  onChange={(e) => setMine({ ...mine, currentPassword: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                />
              </Field>
              <Field label="New password — at least 8 characters">
                <input
                  required
                  minLength={8}
                  type="password"
                  autoComplete="new-password"
                  value={mine.newPassword}
                  onChange={(e) => setMine({ ...mine, newPassword: e.target.value })}
                  className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                />
              </Field>
            </div>

            {mineState.message && (
              <p
                className={`mt-3 rounded-xl px-3 py-2 text-sm ${
                  mineState.ok ? "bg-emerald-500/10 text-emerald-800" : "bg-red-500/10 text-red-700"
                }`}
              >
                {mineState.message}
              </p>
            )}

            <button
              type="submit"
              disabled={mineState.busy}
              className="mt-4 w-full rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60 sm:w-auto"
            >
              {mineState.busy ? "Changing…" : "Change password"}
            </button>
          </form>
        )}

        {/* ---- Role reference -------------------------------------------- */}
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          {roles.map((r) => (
            <div key={r.value} className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-sm font-semibold">{r.label}</p>
              <p className="mt-1 text-xs text-[var(--muted)]">{ROLE_SUMMARY[r.value]}</p>
            </div>
          ))}
        </div>

        <div className="mb-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="text-sm font-bold">Admin presence</p>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {admins.filter((admin) => admin.online && !admin.locked).length} online now · {admins.length} admin accounts · locked accounts cannot use existing sessions.
          </p>
        </div>

        {/* ---- The people ------------------------------------------------ */}
        {loading ? (
          <div className="py-12 text-center text-[var(--muted)]">Loading…</div>
        ) : admins.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border)] py-12 text-center text-[var(--muted)]">
            No admin accounts yet.
          </div>
        ) : (
          <div className="space-y-3">
            {admins.map((admin) => {
              const isOpen = expanded === admin.id;
              const isEditing = editing === admin.id;
              const adjusted = admin.overrides.grant.length + admin.overrides.revoke.length;
              const busy = savingId === admin.id;

              return (
                <div key={admin.id} className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
                  {/* Stacked on a phone: a name, a role select and three
                      buttons on one flex-wrap row is the ragged block this
                      page used to be below 640px. */}
                  <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-semibold text-[var(--foreground)]">{admin.name ?? "—"}</p>
                        {admin.mfaEnabled && (
                          <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700">
                            2FA on
                          </span>
                        )}
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${admin.locked ? "bg-red-500/10 text-red-700" : admin.online ? "bg-emerald-500/10 text-emerald-700" : "bg-slate-500/10 text-slate-600"}`}>
                          {admin.locked ? "Locked" : admin.online ? "Online" : "Offline"}
                        </span>
                        {saved === admin.id && (
                          <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-600">
                            <CheckIcon className="h-3 w-3" /> Saved
                          </span>
                        )}
                        {adjusted > 0 && (
                          <span className="shrink-0 rounded-full bg-[var(--accent)]/10 px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--accent)]">
                            {adjusted} adjusted
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 flex items-center gap-1.5 text-sm text-[var(--muted)]">
                        <MailIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{admin.email}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={admin.adminRole}
                        disabled={busy}
                        onChange={(e) => save(admin.id, { adminRole: e.target.value })}
                        className="min-w-0 flex-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm disabled:opacity-60 lg:flex-none"
                      >
                        {roles.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>

                      {admin.adminRole === "growth" && (
                        <select
                          value={admin.growthTitle ?? "rep"}
                          disabled={busy}
                          onChange={(e) => save(admin.id, { growthTitle: e.target.value })}
                          className="min-w-0 flex-1 rounded-xl border border-[var(--border)] px-3 py-2 text-sm disabled:opacity-60 lg:flex-none"
                        >
                          {growthTitles.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        onClick={() => void toggleLock(admin)}
                        disabled={busy}
                        className={`whitespace-nowrap rounded-xl border px-3 py-2 text-sm font-semibold transition disabled:opacity-50 ${admin.locked ? "border-emerald-300 text-emerald-700 hover:bg-emerald-50" : "border-red-200 text-red-700 hover:bg-red-50"}`}
                      >
                        {admin.locked ? "Unlock" : "Lock out"}
                      </button>

                      <button
                        onClick={() => (isEditing ? setEditing(null) : startEditing(admin))}
                        className="whitespace-nowrap rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--muted)] transition hover:bg-[var(--surface-alt)]"
                      >
                        {isEditing ? "Close" : "Login details"}
                      </button>

                      <button
                        onClick={() => void sendLoginEmail(admin)}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--muted)] transition hover:bg-[var(--surface-alt)] disabled:opacity-50"
                      >
                        <MailIcon className="h-4 w-4" />
                        Send login email
                      </button>

                      <button
                        onClick={() => {
                          setExpanded(isOpen ? null : admin.id);
                          setEditing(null);
                        }}
                        className="whitespace-nowrap rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--muted)] transition hover:bg-[var(--surface-alt)]"
                      >
                        {isOpen ? "Done" : "Access"}
                      </button>

                      <button
                        onClick={() => revoke(admin)}
                        disabled={busy}
                        aria-label={`Remove admin access for ${admin.name ?? admin.email}`}
                        className="rounded-xl border border-[var(--border)] p-2 text-[var(--muted)] transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* ---- Name, email, password ------------------------- */}
                  {isEditing && (
                    <form
                      onSubmit={async (event) => {
                        event.preventDefault();
                        const patch: { name?: string; email?: string; password?: string } = {};
                        if (account.name !== (admin.name ?? "")) patch.name = account.name;
                        if (account.email !== admin.email) patch.email = account.email;
                        if (account.password) patch.password = account.password;
                        if (Object.keys(patch).length === 0) {
                          setEditing(null);
                          return;
                        }
                        const ok = await save(admin.id, patch);
                        if (ok) {
                          setAccount({ ...account, password: "" });
                          setEditing(null);
                        }
                      }}
                      className="border-t border-[var(--border)] bg-[var(--surface-alt)]/60 p-4"
                    >
                      <p className="mb-3 text-xs text-[var(--muted)]">
                        What this person types at{" "}
                        <code className="rounded bg-[var(--surface)] px-1 py-0.5 font-mono">{signInPath}</code>.
                        Changing the email changes their username.
                      </p>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Name">
                          <input
                            value={account.name}
                            onChange={(e) => setAccount({ ...account, name: e.target.value })}
                            className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                          />
                        </Field>
                        <Field label="Email">
                          <input
                            type="email"
                            value={account.email}
                            onChange={(e) => setAccount({ ...account, email: e.target.value })}
                            className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm"
                          />
                        </Field>
                        <Field label="New password — leave blank to keep the current one">
                          <input
                            type="text"
                            autoComplete="new-password"
                            minLength={8}
                            value={account.password}
                            onChange={(e) => setAccount({ ...account, password: e.target.value })}
                            placeholder="••••••••"
                            className="w-full rounded-xl border border-[var(--border)] px-3 py-2.5 font-mono text-sm"
                          />
                        </Field>
                      </div>

                      <p className="mt-2 text-xs text-[var(--muted)]">
                        Nobody can read an existing password, including you — resetting replaces it.
                        Tell the person the new one yourself.
                      </p>

                      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                        >
                          {busy ? "Saving…" : "Save login details"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditing(null)}
                          className="rounded-xl border border-[var(--border)] px-5 py-2.5 text-sm font-semibold text-[var(--muted)]"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {/* ---- Capabilities ---------------------------------- */}
                  {isOpen && (
                    <div className="border-t border-[var(--border)] bg-[var(--surface-alt)]/60 p-4">
                      <p className="mb-3 text-xs text-[var(--muted)]">
                        Ticked is what they can reach. Anything different from the{" "}
                        <span className="font-semibold">{admin.label}</span> preset is marked, and
                        stays marked if the preset changes later.
                      </p>

                      <div className="grid gap-2 sm:grid-cols-2">
                        {allCapabilities.map((capability) => {
                          const has = admin.capabilities.includes(capability.value);
                          const inPreset = admin.presetCapabilities.includes(capability.value);
                          const granted = has && !inPreset;
                          const revoked = !has && inPreset;

                          return (
                            <label
                              key={capability.value}
                              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition ${
                                granted
                                  ? "border-emerald-300 bg-emerald-50"
                                  : revoked
                                    ? "border-amber-300 bg-amber-50"
                                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={has}
                                disabled={busy}
                                onChange={() => toggleCapability(admin, capability.value)}
                                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block font-medium text-[var(--foreground)]">
                                  {capability.label}
                                </span>
                                {granted && (
                                  <span className="mt-0.5 block text-xs font-semibold text-emerald-600">
                                    Added for this person
                                  </span>
                                )}
                                {revoked && (
                                  <span className="mt-0.5 block text-xs font-semibold text-amber-600">
                                    Removed for this person
                                  </span>
                                )}
                              </span>
                            </label>
                          );
                        })}
                      </div>

                      {/* ---- Branch access -------------------------------
                          Independent of the "Branches" capability above: that
                          box gates the /admin/branches area itself, this one
                          narrows which branches' students, staff and other
                          branch-scoped records this person can reach at all. */}
                      <div className="mt-4 border-t border-[var(--border)] pt-4">
                        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-sm hover:border-[var(--border-strong)]">
                          <input
                            type="checkbox"
                            checked={branchRestrictOpen[admin.id] ?? admin.branchIds !== null}
                            disabled={busy}
                            onChange={() => toggleBranchRestriction(admin)}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium text-[var(--foreground)]">
                              Restrict to specific branches
                            </span>
                            <span className="mt-0.5 block text-xs text-[var(--muted)]">
                              {admin.branchIds === null
                                ? "Off — this person can see every branch."
                                : `On — limited to ${admin.branchIds.length} of ${branches.length} branch${branches.length === 1 ? "" : "es"}.`}
                            </span>
                          </span>
                        </label>

                        {(branchRestrictOpen[admin.id] ?? admin.branchIds !== null) && (
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            {branches.length === 0 ? (
                              <p className="text-xs text-[var(--muted)]">No branches exist yet.</p>
                            ) : (
                              branches.map((branch) => {
                                const checked = (admin.branchIds ?? []).includes(branch.id);
                                return (
                                  <label
                                    key={branch.id}
                                    className={`flex cursor-pointer items-center gap-2 rounded-xl border p-2.5 text-sm transition ${
                                      checked
                                        ? "border-emerald-300 bg-emerald-50"
                                        : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]"
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={busy}
                                      onChange={() => toggleBranch(admin, branch.id)}
                                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                                    />
                                    <span className="min-w-0 flex-1 truncate font-medium text-[var(--foreground)]">
                                      {branch.name}
                                    </span>
                                  </label>
                                );
                              })
                            )}
                          </div>
                        )}
                        {(branchRestrictOpen[admin.id] ?? admin.branchIds !== null) &&
                          branches.length > 0 &&
                          (admin.branchIds ?? []).length === 0 && (
                            <p className="mt-2 text-xs text-[var(--muted)]">
                              Nothing picked yet — until at least one branch is ticked, this is the
                              same as leaving the restriction off.
                            </p>
                          )}
                      </div>

                      {adjusted > 0 && (
                        <button
                          onClick={() => save(admin.id, { capabilities: admin.presetCapabilities })}
                          disabled={busy}
                          className="mt-4 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--muted)] transition hover:bg-[var(--surface-alt)] disabled:opacity-50 sm:w-auto"
                        >
                          Reset to the {admin.label} preset
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AdminShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold text-[var(--muted)]">{label}</span>
      {children}
    </label>
  );
}
