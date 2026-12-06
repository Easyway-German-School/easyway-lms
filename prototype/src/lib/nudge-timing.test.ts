import { describe, expect, it } from "vitest";
import { buildProfile, type RawEvent } from "@/lib/learner-signals";
import { lagosHour } from "@/lib/campus-notify-policy";
import { nextGoodSendTime } from "@/lib/nudge-timing";

/** A night-owl habit: a visit most evenings at Lagos hour 21, for six weeks. */
function nightOwlEvents(): RawEvent[] {
  const events: RawEvent[] = [];
  for (let day = 0; day < 40; day += 1) {
    const at = new Date(Date.UTC(2026, 0, 1 + day, 20, 0, 0)); // UTC 20:00 == Lagos 21:00
    events.push({
      area: "materials",
      action: "view",
      durationSeconds: 300,
      hourLocal: 21,
      occurredAt: at,
    });
  }
  return events;
}

describe("nextGoodSendTime", () => {
  it("returns null when there is not enough evidence of a rhythm", () => {
    const profile = buildProfile([], new Date());
    expect(nextGoodSendTime(profile)).toBeNull();
  });

  it("picks the student's own good hour, not whatever hour it is now", () => {
    const now = new Date(Date.UTC(2026, 1, 10, 6, 0, 0)); // Lagos 07:00
    const profile = buildProfile(nightOwlEvents(), now);

    const sendAt = nextGoodSendTime(profile, now);
    expect(sendAt).not.toBeNull();
    expect(lagosHour(sendAt as Date)).toBe(21);
    // Later today, not next week.
    expect((sendAt as Date).getTime() - now.getTime()).toBeLessThan(24 * 3_600_000);
  });

  it("does not manufacture a delay when the good hour is right now", () => {
    const now = new Date(Date.UTC(2026, 1, 10, 20, 0, 0)); // Lagos 21:00, the habit's own hour
    const profile = buildProfile(nightOwlEvents(), now);

    const sendAt = nextGoodSendTime(profile, now);
    expect(sendAt).not.toBeNull();
    expect((sendAt as Date).getTime()).toBe(now.getTime());
  });
});
