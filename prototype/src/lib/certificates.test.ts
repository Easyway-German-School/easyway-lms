import { describe, expect, it } from "vitest";
import { toCertificateView } from "./certificates";
import { buildLedger, emptyLedger, type LedgerChargeInput } from "./finance/ledger";

const NOW = new Date("2026-12-23T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function charge(overrides: Partial<LedgerChargeInput> & { id: string }): LedgerChargeInput {
  return {
    level: "A1",
    amount: 180_000,
    waivedAmount: 0,
    legacyArrears: false,
    createdAt: new Date(NOW.getTime() - 60 * DAY),
    ...overrides,
  };
}

function certificateRow(overrides: Partial<Parameters<typeof toCertificateView>[0]> = {}) {
  return {
    id: "cert-1",
    kind: "achievement",
    level: "B1",
    award: "pass",
    serial: "EW/CERT/2026/B1/0001",
    verifyCode: "ABCDE-FGHJK",
    averageScore: 72,
    passed: true,
    studentName: "Ebere Chukwujekwu",
    studentCode: "EW/2026/B1/N055",
    branchName: null,
    tutorName: null,
    issuedAt: NOW,
    courseStart: null,
    courseEnd: null,
    revokedAt: null,
    ...overrides,
  };
}

describe("toCertificateView — the next-level-tuition certificate bug", () => {
  it("does not stamp a settled B1 certificate PROVISIONAL just because B2 has not been paid yet", () => {
    const ledger = buildLedger(
      [
        charge({ id: "a2", level: "A2", amount: 150_000, createdAt: new Date(NOW.getTime() - 180 * DAY) }),
        charge({ id: "b1", level: "B1", amount: 180_000, createdAt: new Date(NOW.getTime() - 90 * DAY) }),
        // The level the student is CURRENTLY sitting, charged but not yet paid.
        charge({ id: "b2", level: "B2", amount: 180_000, createdAt: NOW }),
      ],
      330_000,
      NOW,
    );

    const view = toCertificateView(certificateRow({ level: "B1" }), ledger);
    expect(view.provisional).toBe(false);
    expect(view.outstanding).toBe(0);
  });

  it("still stamps a certificate PROVISIONAL when ITS OWN level is unpaid", () => {
    const ledger = buildLedger(
      [charge({ id: "b1", level: "B1", amount: 180_000, createdAt: new Date(NOW.getTime() - 10 * DAY) })],
      0,
      NOW,
    );

    const view = toCertificateView(certificateRow({ level: "B1" }), ledger);
    expect(view.provisional).toBe(true);
    expect(view.outstanding).toBe(180_000);
  });

  it("still stamps PROVISIONAL when an earlier level is left unpaid", () => {
    const ledger = buildLedger(
      [
        charge({ id: "a2", level: "A2", amount: 150_000, createdAt: new Date(NOW.getTime() - 180 * DAY) }),
        charge({ id: "b1", level: "B1", amount: 180_000, createdAt: new Date(NOW.getTime() - 90 * DAY) }),
      ],
      // Enough for B1 only; A2 is left open.
      180_000,
      NOW,
    );

    const view = toCertificateView(certificateRow({ level: "B1" }), ledger);
    expect(view.provisional).toBe(true);
    expect(view.outstanding).toBe(150_000);
  });

  it("falls back to the given figure when the student has no ledger at all", () => {
    const view = toCertificateView(certificateRow({ level: "A1" }), emptyLedger(0), 150_000);
    expect(view.provisional).toBe(true);
    expect(view.outstanding).toBe(150_000);
  });
});
