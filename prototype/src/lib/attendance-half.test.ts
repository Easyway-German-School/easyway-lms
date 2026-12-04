import { describe, expect, it, vi } from "vitest";

const students = [
  { id: "campus", deliveryMode: "physical" },
  { id: "remote", deliveryMode: "Online" },
  { id: "both", deliveryMode: "hybrid" },
];
let existing: Array<{ studentId: string; deliveryHalf: string }> = [];

vi.mock("@/lib/prisma", () => ({
  prisma: {
    student: { findMany: async () => students },
    attendance: { findMany: async () => existing },
  },
}));

import { attendanceHalves } from "@/lib/attendance-half";

const ids = students.map((student) => student.id);
const halves = async () => ids.map(await attendanceHalves(ids, new Date("2026-12-01")));

describe("attendanceHalves", () => {
  it("follows how the student attends when nothing is marked yet", async () => {
    existing = [];
    expect(await halves()).toEqual(["campus", "online", "campus"]);
  });

  it("corrects a mark already on that date instead of adding a second", async () => {
    existing = [
      { studentId: "remote", deliveryHalf: "campus" },
      { studentId: "both", deliveryHalf: "online" },
    ];
    expect(await halves()).toEqual(["campus", "campus", "online"]);
  });

  it("keeps the student's own half when both are marked", async () => {
    existing = [
      { studentId: "remote", deliveryHalf: "campus" },
      { studentId: "remote", deliveryHalf: "online" },
    ];
    expect((await halves())[1]).toBe("online");
  });
});
