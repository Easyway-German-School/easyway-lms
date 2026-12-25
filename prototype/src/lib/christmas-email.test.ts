import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rows: new Map<string, { id: string; to: string; status: string }>(),
  sent: [] as string[],
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    tenant: { findUnique: async () => ({ id: "t1" }) },
    lecturer: { findMany: async () => [{ user: { id: "u-both", name: "Tola Ade", email: "tola@gmail.com" } }] },
    student: {
      findMany: async () => [
        { id: "s1", user: { id: "u1", name: "Ada <b>", email: "Ada@gmail.com" } },
        { id: "s2", user: { id: "u2", name: "Ada again", email: "ada@gmail.com" } },
        { id: "s3", user: { id: "u-both", name: "Tola Ade", email: "tola@gmail.com" } },
        { id: "s4", user: { id: "u4", name: "Muted", email: "muted@gmail.com" } },
        { id: "s5", user: { id: "u5", name: "Phone", email: "0803@student.easywayschoollms.com.ng" } },
      ],
    },
    emailMessage: {
      findMany: async ({ where }: { where: { id: { in?: string[] } } }) =>
        [...db.rows.values()].filter((row) => !where.id.in || (where.id.in.includes(row.id) && row.status === "queued")),
      createMany: async ({ data }: { data: { id: string; to: string }[] }) => {
        for (const row of data) if (!db.rows.has(row.id)) db.rows.set(row.id, { ...row, status: "queued" });
      },
    },
  },
}));
vi.mock("@/lib/notification-prefs", () => ({
  mutedChannelsFor: async () => new Map([["u4", { inApp: true, push: true, email: false, sms: true }]]),
}));
vi.mock("@/lib/email-queue", () => ({
  unsubscribeUrl: (email: string) => `https://x/unsubscribe?email=${email}&token=t`,
  deliverQueued: async (row: { id: string; to: string }) => {
    db.sent.push(row.to);
    db.rows.get(row.id)!.status = "sent";
  },
}));

import { isMailable, renderChristmasEmail, sendChristmasEmails } from "@/lib/christmas-email";

describe("the Christmas email", () => {
  it("sends nothing outside the window", async () => {
    await sendChristmasEmails(new Date("2026-12-27T10:00:00Z"));
    await sendChristmasEmails(new Date("2027-12-25T10:00:00Z"));
    expect(db.sent).toEqual([]);
  });

  it("reaches each inbox once, however often the cron runs", async () => {
    const day = new Date("2026-12-25T12:00:00Z");
    await Promise.all([sendChristmasEmails(day), sendChristmasEmails(day)]);
    await sendChristmasEmails(day);
    expect([...db.rows.values()].map((row) => row.to).sort()).toEqual(["ada@gmail.com", "tola@gmail.com"]);
  });

  it("skips logins the office made up and test domains", () => {
    expect(isMailable("0803@student.easywayschoollms.com.ng")).toBe(false);
    expect(isMailable("a@b.test")).toBe(false);
    expect(isMailable("ada@gmail.com")).toBe(true);
  });

  it("thanks tutors as tutors and escapes names", () => {
    const base = { userId: "u", email: "a@b.com" };
    expect(renderChristmasEmail({ ...base, name: "<i>x", role: "tutor" }, "https://x")).toContain("/lecturer/dashboard");
    expect(renderChristmasEmail({ ...base, name: "<i>x", role: "student" }, "https://x")).not.toContain("<i>x");
  });
});
