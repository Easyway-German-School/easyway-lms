import { beforeEach, describe, expect, it, vi } from "vitest";
import { currentScope, runWithTenant } from "@/lib/tenant/context";

/**
 * The verify route and /enrollment/success run with no school in context. The
 * first query asks "who paid?", and tenant isolation refused it, so a confirmed
 * charge was reported as unrecordable. These tests watch the scope that each
 * query actually runs under.
 */

const seen: Array<{ query: string; kind: string; tenantId?: string }> = [];

function note(query: string) {
  const scope = currentScope();
  // What the real isolation layer does with a tenant-owned table and no scope.
  if (!scope || scope.kind === "none") throw new Error(`${query} ran with no tenant in context`);
  seen.push({ query, kind: scope.kind, tenantId: scope.tenantId });
}

vi.mock("@/lib/prisma", () => ({
  prisma: {
    student: {
      findUnique: async () => {
        note("student.findUnique");
        return { id: "student-1", tenantId: "school-1", level: "A1" };
      },
    },
    payment: {
      findFirst: async () => {
        note("payment.findFirst");
        // Already recorded: persist stops here, which is all these tests need.
        return { id: "payment-1", status: "completed", invoice: null };
      },
    },
  },
}));
vi.mock("@/lib/guarded-fetch", () => ({
  guardedFetch: async () =>
    new Response(
      JSON.stringify({
        data: { status: "success", reference: "ref-1", amount: 5_000_000, metadata: { studentId: "student-1" } },
      }),
      { status: 200 },
    ),
}));
vi.mock("@/lib/tutor-reveal", () => ({ revealTutorAfterPayment: async () => null }));
vi.mock("@/lib/enrolment-letter-trigger", () => ({ notifyEnrolmentLetterIfSettled: async () => null }));
vi.mock("@/lib/payment-receipt-email", () => ({ sendPaymentReceiptEmail: async () => null }));

import { verifyPaystackTransaction } from "@/lib/paystack-verify";

describe("verifyPaystackTransaction tenant scope", () => {
  beforeEach(() => {
    seen.length = 0;
    vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_not_a_real_key");
  });

  it("records for a caller with no school, then pins the student's school", async () => {
    const result = await verifyPaystackTransaction("ref-1");
    expect(result.persistFailed).toBeUndefined();
    expect(seen[0]).toMatchObject({ query: "student.findUnique", kind: "unscoped" });
    expect(seen.at(-1)).toMatchObject({ query: "payment.findFirst", kind: "tenant", tenantId: "school-1" });
  });

  it("keeps a caller who already has a school inside it", async () => {
    await runWithTenant("school-1", () => verifyPaystackTransaction("ref-1"));
    expect(seen.map((entry) => entry.kind)).not.toContain("unscoped");
  });
});
