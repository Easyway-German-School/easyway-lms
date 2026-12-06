import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/admin-roles";
import { prisma, unguardedPrisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/prisma-guard";
import { profileFor } from "@/lib/learner-intelligence";
import { hourLabel } from "@/lib/learner-signals";
import { getStudentMastery, MASTERY_SKILLS } from "@/lib/skill-mastery";
import { isReceivedPayment } from "@/lib/payment";

/**
 * STUDENT INTELLIGENCE — one student's whole pattern, in one read.
 *
 * Remote View (../remote) answers "what is on their screen right now" for a
 * phone call in progress, and deliberately stays thin on history to keep its
 * 30-second poll cheap. This is the other half: no polling, a single load,
 * and every pattern the school has on this one person in one place — how
 * they learn (the behaviour engine), what they have actually mastered
 * (skill-mastery.ts), what they have paid for and when (the payment history
 * Remote View intentionally does not carry), and which pathway/package they
 * have actually run with.
 *
 * SAME PRIVACY RULES AS REMOTE VIEW. Amounts are dropped, not zeroed, for an
 * admin without `payments`. A student's analytics opt-out blanks the
 * behaviour and activity trail. Every open is audited, once per sitting,
 * same as a Remote View visit — reading this much about one named person is
 * exactly as privileged as reading their screen.
 */

export const dynamic = "force-dynamic";

/** A deep-dive, not a live mirror — wide enough to see months, not a session. */
const TRAIL_LIMIT = 150;
const PAYMENT_LIMIT = 100;
const AUDIT_DEDUPE_MINUTES = 10;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const admin = auth.admin;
  if (!admin.can("students")) return NextResponse.json({ error: "Not permitted" }, { status: 403 });

  const { id } = await params;
  const canSeeMoney = admin.can("payments");

  const student = await prisma.student.findUnique({
    where: { id },
    select: {
      id: true,
      studentCode: true,
      level: true,
      status: true,
      pathway: true,
      classType: true,
      deliveryMode: true,
      examReadiness: true,
      germanyGoal: true,
      germanyGoalNote: true,
      germanyGoalSetAt: true,
      createdAt: true,
      classesStartedAt: true,
      branch: { select: { name: true } },
      tutor: { select: { user: { select: { name: true } } } },
      user: { select: { id: true, name: true, email: true, analyticsOptOutAt: true } },
      payments: {
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: PAYMENT_LIMIT,
        select: { id: true, amount: true, currency: true, status: true, method: true, description: true, level: true, createdAt: true },
      },
    },
  });
  if (!student) return NextResponse.json({ error: "No such student" }, { status: 404 });

  const name = student.user.name ?? student.user.email ?? "This student";
  const optedOut = Boolean(student.user.analyticsOptOutAt);

  const [behaviour, skills, trail] = await Promise.all([
    optedOut ? Promise.resolve(null) : profileFor(student.user.id, name),
    getStudentMastery(student.id),
    optedOut
      ? Promise.resolve([])
      : prisma.learnerUsageEvent.findMany({
          where: { userId: student.user.id },
          orderBy: { occurredAt: "desc" },
          take: TRAIL_LIMIT,
          select: { id: true, area: true, action: true, path: true, detail: true, hourLocal: true, durationSeconds: true, occurredAt: true },
        }),
  ]);

  /**
   * "What they actually paid for", grouped the same way the receipt itself
   * reads it: `description` carries the category (a level's tuition, the
   * registration fee, a Travel Package deposit) because this school tracks
   * no separate product/SKU table — see lib/payment.ts and lib/access.ts,
   * which already key off this same free-text field for the real money gate.
   */
  const received = student.payments.filter((p) => isReceivedPayment(p.status));
  const byCategory = new Map<string, { count: number; total: number }>();
  for (const payment of received) {
    const key = payment.description?.trim() || "Uncategorised";
    const row = byCategory.get(key) ?? { count: 0, total: 0 };
    row.count += 1;
    row.total += payment.amount;
    byCategory.set(key, row);
  }
  const packageBreakdown = [...byCategory.entries()]
    .map(([category, row]) => ({ category, ...row }))
    .sort((a, b) => b.total - a.total);

  const now = new Date();
  const recentlyLogged = await unguardedPrisma.auditLog.findFirst({
    where: {
      action: "studentIntelligenceView",
      model: "Student",
      recordId: student.id,
      actorId: admin.userId,
      at: { gte: new Date(now.getTime() - AUDIT_DEDUPE_MINUTES * 60000) },
    },
    select: { id: true },
  });
  if (!recentlyLogged) {
    await writeAudit(unguardedPrisma, {
      action: "studentIntelligenceView",
      model: "Student",
      recordId: student.id,
      severity: "notice",
      summary: `Viewed ${name}'s full pattern (behaviour, skills, activity${canSeeMoney ? ", payments" : ""})`,
    });
  }

  return NextResponse.json({
    generatedAt: now.toISOString(),
    identity: {
      id: student.id,
      studentCode: student.studentCode,
      name,
      level: student.level,
      status: student.status,
      pathway: student.pathway,
      classType: student.classType,
      deliveryMode: student.deliveryMode,
      branch: student.branch?.name ?? null,
      tutor: student.tutor?.user.name ?? null,
      joinedAt: student.createdAt.toISOString(),
    },
    goal: {
      examReadiness: student.examReadiness,
      germanyGoal: student.germanyGoal,
      germanyGoalNote: student.germanyGoalNote,
      germanyGoalSetAt: student.germanyGoalSetAt ? student.germanyGoalSetAt.toISOString() : null,
    },
    optedOut,
    behaviour: behaviour
      ? {
          archetype: behaviour.archetype,
          summary: behaviour.summary,
          engagementScore: behaviour.engagementScore,
          riskScore: behaviour.riskScore,
          predictability: behaviour.predictability,
          sessionsPerWeek: behaviour.sessionsPerWeek,
          avgSessionMinutes: behaviour.avgSessionMinutes,
          daysSinceSeen: behaviour.daysSinceSeen,
          peakHourLabel: behaviour.peakHour === null ? null : hourLabel(behaviour.peakHour),
          currentStreak: behaviour.signals.currentStreak,
          longestStreak: behaviour.signals.longestStreak,
          totalMinutes: behaviour.signals.totalMinutes,
          areaMix: behaviour.signals.areaMix.slice(0, 6),
        }
      : null,
    skills: MASTERY_SKILLS.map((skill) => {
      const row = skills.find((s) => s.skill === skill);
      return { skill, mastery: row?.mastery ?? null, attempts: row?.attempts ?? 0, lastActivityAt: row?.lastActivityAt?.toISOString() ?? null };
    }),
    money: canSeeMoney
      ? {
          packageBreakdown,
          payments: received.map((p) => ({
            id: p.id,
            amount: p.amount,
            currency: p.currency,
            method: p.method,
            description: p.description,
            level: p.level,
            at: p.createdAt.toISOString(),
          })),
        }
      : null,
    trail: trail.map((row) => ({
      id: row.id,
      area: row.area,
      action: row.action,
      path: row.path,
      detail: row.detail,
      hourLabel: row.hourLocal === null ? null : hourLabel(row.hourLocal),
      seconds: row.durationSeconds,
      at: row.occurredAt.toISOString(),
    })),
  });
}
