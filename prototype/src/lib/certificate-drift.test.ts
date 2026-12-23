import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  chargeFind: vi.fn(),
  certificateFind: vi.fn(),
  recordIncident: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    tuitionCharge: { findMany: (...a: unknown[]) => m.chargeFind(...a) },
    certificate: { findMany: (...a: unknown[]) => m.certificateFind(...a) },
  },
}));
vi.mock("@/lib/incidents", () => ({ recordIncident: (...a: unknown[]) => m.recordIncident(...a) }));

import { findUnrecognizedCertificateLevels, sweepCertificateLevelDrift } from "./certificate-drift";

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.recordIncident.mockResolvedValue(undefined);
});

describe("findUnrecognizedCertificateLevels", () => {
  it("is silent when every level resolves on the ladder", async () => {
    m.chargeFind.mockResolvedValue([{ id: "c1", level: "B1", studentId: "s1" }]);
    m.certificateFind.mockResolvedValue([{ id: "cert1", level: "A2", studentId: "s1" }]);
    expect(await findUnrecognizedCertificateLevels()).toEqual([]);
  });

  it("flags a charge or certificate whose level the ladder does not recognize", async () => {
    m.chargeFind.mockResolvedValue([
      { id: "c1", level: "B1", studentId: "s1" },
      { id: "c2", level: "B1 ", studentId: "s2" }, // stray space — still resolves (trimmed)
      { id: "c3", level: "B1X", studentId: "s3" }, // a real typo
    ]);
    m.certificateFind.mockResolvedValue([{ id: "cert1", level: "Zwischenstufe", studentId: "s4" }]);

    const findings = await findUnrecognizedCertificateLevels();
    expect(findings).toEqual([
      { kind: "charge", studentId: "s3", chargeId: "c3", level: "B1X" },
      { kind: "certificate", studentId: "s4", certificateId: "cert1", level: "Zwischenstufe" },
    ]);
  });
});

describe("sweepCertificateLevelDrift", () => {
  it("raises one Mission Control drift incident per finding", async () => {
    m.chargeFind.mockResolvedValue([{ id: "c3", level: "B1X", studentId: "s3" }]);
    m.certificateFind.mockResolvedValue([]);

    const result = await sweepCertificateLevelDrift();

    expect(result).toEqual({ findings: 1 });
    expect(m.recordIncident).toHaveBeenCalledTimes(1);
    expect(m.recordIncident).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "drift", source: "cron", severity: "high" }),
    );
  });

  it("raises nothing when the data is clean", async () => {
    m.chargeFind.mockResolvedValue([{ id: "c1", level: "A1", studentId: "s1" }]);
    m.certificateFind.mockResolvedValue([{ id: "cert1", level: "A1", studentId: "s1" }]);

    expect(await sweepCertificateLevelDrift()).toEqual({ findings: 0 });
    expect(m.recordIncident).not.toHaveBeenCalled();
  });
});
