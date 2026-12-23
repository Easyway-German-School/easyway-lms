import { LEVELS } from "@/lib/levels";
import { resolvePaymentLevel } from "@/lib/payment-level";

/**
 * THE ONE PLACE PAYMENTS ARE RECONCILED AGAINST CHARGES.
 *
 * `TuitionCharge` rows are the debit side of tuition — one per level a student
 * passes through, fee frozen at creation (see the block comment on the model in
 * prisma/schema.prisma). `Payment` rows are the credit side. This module puts
 * the two together: it allocates a student's total received payments across
 * their open charges OLDEST FIRST (FIFO), and reports what that leaves
 * outstanding.
 *
 * FIFO is not a preference, it is the accounting rule: a payment always pays
 * down the oldest debt first. A student on B1 who pays "for B1" clears any
 * leftover A2 balance before a naira of it counts toward B1. The next-level
 * checkout shows that split openly so it is never a surprise — see
 * src/app/api/paystack/initialize/route.ts.
 *
 * Nothing is stored per allocation. Like the rest of the finance layer
 * (receivables.ts, access.ts, certificates.ts) the answer is recomputed on
 * every read from (charges ordered, total paid), which is deterministic. This
 * file is PURE — no Prisma, no `now` it did not receive — so it unit-tests
 * cleanly and is safe to pull into client code.
 *
 * MONEY IS WHOLE NAIRA throughout, same as `Payment.amount` / `tuitionFeeFor`.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Ladder position, for tie-breaking charges created in the same instant (the
 *  backfill raises several at once). Unknown levels sort last. */
function ladderIndex(level: string): number {
  const i = (LEVELS as readonly string[]).indexOf(String(level ?? "").trim().toUpperCase());
  return i === -1 ? LEVELS.length : i;
}

/**
 * Does `level` resolve to a real rung on the ladder?
 *
 * A charge or certificate with a level that does NOT resolve (a typo, a
 * stray space, a pre-ladder legacy label) sorts last by `ladderIndex` and is
 * therefore excluded from `outstandingThroughLevel` for every real level —
 * invisible to every certificate's debt gate, in either direction. Exported
 * so the Mission Control drift sweep can flag it as data that needs fixing,
 * not silently skip it.
 */
export function isRecognizedLevel(level: string): boolean {
  return (LEVELS as readonly string[]).includes(String(level ?? "").trim().toUpperCase());
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toWholeNaira(value: unknown): number {
  return Math.max(0, Math.round(Number(value) || 0));
}

/**
 * The shape this module needs off a `TuitionCharge`. Maps 1:1 to a Prisma
 * `select`, so a caller can pass rows straight through. `settledAt` is accepted
 * but ignored in the maths — "is it settled" is recomputed here, not trusted
 * from the column.
 */
export type LedgerChargeInput = {
  id: string;
  level: string;
  attempt?: number | null;
  amount: number;
  waivedAmount?: number | null;
  legacyArrears?: boolean | null;
  historyStatus?: string | null;
  historicalPaidAmount?: number | null;
  createdAt: Date | string;
  settledAt?: Date | string | null;
};

export type LedgerPaymentInput = {
  amount: number;
  level?: string | null;
  tuitionChargeId?: string | null;
  description?: string | null;
  createdAt?: Date | string | null;
};

export type LedgerLine = {
  chargeId: string;
  level: string;
  /** Gross fee frozen on the charge. */
  amount: number;
  /** Written off (scholarship / negotiated). */
  waived: number;
  /** What the student is actually expected to pay for this level: amount − waived. */
  net: number;
  /** How much of the student's paid money FIFO assigns to this charge. */
  allocated: number;
  /** Actual received cash allocated to this charge. */
  cashAllocated: number;
  /** Non-cash historical credit explicitly recorded by staff. */
  historicalPaidAmount: number;
  /** net − allocated. */
  outstanding: number;
  /** Potential balance on an unreviewed inferred legacy charge; not collectible yet. */
  reviewOutstanding: number;
  settled: boolean;
  legacyArrears: boolean;
  historyStatus: "confirmed" | "owing" | "paid" | "not_taken_here" | "unreviewed";
  createdAt: string;
  /** Whole days since the charge was raised; 0 if it is future-dated. */
  ageDays: number;
};

export type Ledger = {
  /** FIFO order — oldest charge first. */
  lines: LedgerLine[];

  /** Σ net across recognized charges; unreviewed estimates are excluded. */
  lifetimeCharged: number;
  /** Received payments handed in (clamped ≥ 0). */
  lifetimePaid: number;
  /** Σ allocated — payments that landed against a charge (= min(paid, charged)). */
  lifetimeAllocated: number;
  /** Paid beyond every charge. Real when a student overpays or pays ahead. */
  creditBalance: number;

  /** Σ outstanding — the headline "what the school is still owed". */
  lifetimeOutstanding: number;
  /** Outstanding on charges the normal machinery acts on (locks, promotion gate). */
  goForwardOutstanding: number;
  /** Outstanding on pre-ledger levels backfilled at cutover — chased, never walled. */
  legacyOutstanding: number;
  /** Potential, unreviewed legacy balance. Excluded from debt and access totals. */
  unreviewedOutstanding: number;

  /** Oldest charge with anything still outstanding (any kind). Ageing anchor. */
  oldestOpenLevel: string | null;
  oldestOpenAgeDays: number | null;
  /** Same, restricted to go-forward charges — the clock the portal lock runs on. */
  oldestOpenGoForwardLevel: string | null;
  oldestOpenGoForwardAgeDays: number | null;
  /** ISO date the oldest open go-forward charge was raised — the lock anchor. */
  oldestOpenGoForwardChargeAt: string | null;
};

/**
 * Reconcile `totalPaid` against `charges`, oldest first.
 *
 * `charges` may arrive in any order and may include soft-deleted rows filtered
 * out by the caller's `where`; this sorts what it is given by `createdAt` (then
 * ladder position). Unlabelled payments are applied oldest-charge-first.
 * Payments stamped for a level are applied to that level first, then any
 * remainder flows FIFO. This preserves the customer's stated payment intent
 * without changing the treatment of historical, unlabelled transactions.
 */
export function buildLedger(
  charges: LedgerChargeInput[],
  totalPaid: number,
  now: Date = new Date(),
  paymentDetails?: LedgerPaymentInput[],
): Ledger {
  const nowMs = now.getTime();

  const ordered = [...charges].sort((a, b) => {
    const at = toDate(a.createdAt)?.getTime() ?? 0;
    const bt = toDate(b.createdAt)?.getTime() ?? 0;
    if (at !== bt) return at - bt;
    const levelOrder = ladderIndex(a.level) - ladderIndex(b.level);
    return levelOrder || (Number(a.attempt) || 1) - (Number(b.attempt) || 1);
  });

  const paid = toWholeNaira(totalPaid);
  const lines: LedgerLine[] = ordered.map((charge) => {
    const amount = toWholeNaira(charge.amount);
    const waived = Math.min(amount, toWholeNaira(charge.waivedAmount));
    const historyStatus =
      charge.historyStatus === "owing" ||
      charge.historyStatus === "paid" ||
      charge.historyStatus === "not_taken_here" ||
      charge.historyStatus === "unreviewed"
        ? charge.historyStatus
        : "confirmed";
    const net =
      historyStatus === "not_taken_here" ? 0 : Math.max(0, amount - waived);
    const historicalPaidAmount =
      historyStatus === "paid"
        ? Math.min(net, toWholeNaira(charge.historicalPaidAmount))
        : 0;
    const created = toDate(charge.createdAt);
    const ageDays = created ? Math.max(0, Math.floor((nowMs - created.getTime()) / DAY_MS)) : 0;

    return {
      chargeId: charge.id,
      level: charge.level,
      amount,
      waived,
      net,
      allocated: historicalPaidAmount,
      cashAllocated: 0,
      historicalPaidAmount,
      outstanding: net - historicalPaidAmount,
      reviewOutstanding: 0,
      settled: net === historicalPaidAmount,
      legacyArrears: Boolean(charge.legacyArrears),
      historyStatus,
      createdAt: created ? created.toISOString() : new Date(0).toISOString(),
      ageDays,
    };
  });

  const allocate = (indices: number[], amount: number): number => {
    let remaining = amount;
    for (const index of indices) {
      const line = lines[index];
      const allocated = Math.min(remaining, line.outstanding);
      line.allocated += allocated;
      line.cashAllocated += allocated;
      line.outstanding -= allocated;
      line.settled = line.outstanding === 0;
      remaining -= allocated;
      if (remaining === 0) break;
    }
    return remaining;
  };

  const fifoIndices = lines.flatMap((line, index) =>
    line.historyStatus === "unreviewed" ? [] : [index],
  );
  let remaining = paid;
  if (paymentDetails) {
    const chronological = [...paymentDetails].sort((a, b) => {
      const at = toDate(a.createdAt)?.getTime() ?? 0;
      const bt = toDate(b.createdAt)?.getTime() ?? 0;
      return at - bt;
    });
    for (const payment of chronological) {
      if (remaining <= 0) break;
      const amount = Math.min(remaining, toWholeNaira(payment.amount));
      remaining -= amount;
      const chargeIndex = payment.tuitionChargeId
        ? lines.findIndex(
            (line) =>
              line.chargeId === payment.tuitionChargeId &&
              line.historyStatus !== "unreviewed",
          )
        : -1;
      const afterCharge =
        chargeIndex >= 0 ? allocate([chargeIndex], amount) : amount;
      const level = resolvePaymentLevel({
        stamped: payment.level,
        description: payment.description,
      });
      const matchingIndices = level
        ? lines.flatMap((line, index) =>
            line.historyStatus !== "unreviewed" && line.level.toUpperCase() === level ? [index] : [],
          )
        : [];
      const afterLevel = allocate(matchingIndices, afterCharge);
      allocate(fifoIndices, afterLevel);
    }
  }
  remaining = allocate(fifoIndices, remaining);

  for (const line of lines) {
    if (line.historyStatus !== "unreviewed") continue;
    line.reviewOutstanding = line.net;
    line.outstanding = 0;
    line.settled = true;
  }

  const recognized = lines.filter((line) => line.historyStatus !== "unreviewed");
  const lifetimeCharged = recognized.reduce((sum, line) => sum + line.net, 0);
  const lifetimeAllocated = recognized.reduce((sum, line) => sum + line.cashAllocated, 0);
  const lifetimeOutstanding = recognized.reduce((sum, line) => sum + line.outstanding, 0);
  const unreviewedOutstanding = lines.reduce((sum, line) => sum + line.reviewOutstanding, 0);
  const goForwardOutstanding = lines
    .filter((line) => line.historyStatus !== "unreviewed" && !line.legacyArrears)
    .reduce((sum, line) => sum + line.outstanding, 0);
  const legacyOutstanding = lifetimeOutstanding - goForwardOutstanding;

  const firstOpen = recognized.find((line) => line.outstanding > 0) ?? null;
  const firstOpenGoForward = recognized.find((line) => line.outstanding > 0 && !line.legacyArrears) ?? null;

  return {
    lines,
    lifetimeCharged,
    lifetimePaid: paid,
    lifetimeAllocated,
    creditBalance: remaining,
    lifetimeOutstanding,
    goForwardOutstanding,
    legacyOutstanding,
    unreviewedOutstanding,
    oldestOpenLevel: firstOpen?.level ?? null,
    oldestOpenAgeDays: firstOpen?.ageDays ?? null,
    oldestOpenGoForwardLevel: firstOpenGoForward?.level ?? null,
    oldestOpenGoForwardAgeDays: firstOpenGoForward?.ageDays ?? null,
    oldestOpenGoForwardChargeAt: firstOpenGoForward?.createdAt ?? null,
  };
}

/**
 * An empty ledger — for a student who has no `TuitionCharge` rows yet (mid
 * rollout, before the backfill, or a brand-new record between signup and the
 * first `ensureChargeForLevel`). Callers can treat this as "the ledger says
 * nothing, fall back to the per-level figure".
 */
export function emptyLedger(totalPaid = 0): Ledger {
  return buildLedger([], totalPaid);
}

/** Whether the ledger has anything to say — i.e. at least one charge exists. */
export function ledgerIsPopulated(ledger: Ledger): boolean {
  return ledger.lines.length > 0;
}

/**
 * What is still owed through a given level, inclusive — this level's own
 * charge and every level before it on the ladder, but NOT a level after it.
 *
 * A certificate is per-level proof of that level, so its provisional stamp
 * must gate on debt up to and including that level only. A student sitting
 * B2 who owes nothing on A1/A2/B1 but has not yet paid the B2 charge just
 * raised must still get a clean B1 certificate — B2's balance is a different
 * course and does not concern it. Debt left over from an EARLIER level still
 * blocks it, same as it always has.
 */
export function outstandingThroughLevel(ledger: Ledger, level: string): number {
  const cutoff = ladderIndex(level);
  return ledger.lines
    .filter((line) => ladderIndex(line.level) <= cutoff)
    .reduce((sum, line) => sum + line.outstanding, 0);
}
