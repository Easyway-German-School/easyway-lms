import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CARD_POSES,
  cardPoseFor,
  christmasCardName,
  christmasPopupKey,
  festiveBecca,
  isChristmasEmailWindow,
  isChristmasPopupTime,
  isChristmasSeason,
  seasonGreeting,
} from "@/lib/christmas";

const at = (iso: string) => new Date(iso);

describe("christmas dates, on a Lagos clock", () => {
  it("puts the look up on 20 December and takes it down after 1 January", () => {
    expect(isChristmasSeason(at("2026-12-19T22:59:00Z"))).toBe(false);
    expect(isChristmasSeason(at("2026-12-19T23:00:00Z"))).toBe(true);
    expect(isChristmasSeason(at("2027-01-01T22:59:00Z"))).toBe(true);
    expect(isChristmasSeason(at("2027-01-01T23:00:00Z"))).toBe(false);
  });

  it("shows the popup only around Christmas", () => {
    expect(isChristmasPopupTime(at("2026-12-25T10:00:00Z"))).toBe(true);
    expect(isChristmasPopupTime(at("2026-12-29T10:00:00Z"))).toBe(false);
  });

  it("sends the email in 2026 only, on the 25th and 26th", () => {
    expect(isChristmasEmailWindow(at("2026-12-24T22:59:00Z"))).toBe(false);
    expect(isChristmasEmailWindow(at("2026-12-25T10:00:00Z"))).toBe(true);
    expect(isChristmasEmailWindow(at("2026-12-26T23:00:00Z"))).toBe(false);
    expect(isChristmasEmailWindow(at("2027-12-25T10:00:00Z"))).toBe(false);
  });

  it("moves the greeting on", () => {
    expect(seasonGreeting(at("2026-12-25T10:00:00Z")).english).toBe("Merry Christmas");
    expect(seasonGreeting(at("2026-12-30T10:00:00Z")).english).toBe("Happy holidays");
    expect(seasonGreeting(at("2027-01-01T10:00:00Z")).english).toBe("Happy New Year");
  });

  it("gives each person one popup a year", () => {
    expect(christmasPopupKey("a", at("2026-12-25T10:00:00Z"))).not.toBe(christmasPopupKey("a", at("2027-12-25T10:00:00Z")));
  });
});

describe("Becca's outfit", () => {
  it("exists for every bust she can appear in", () => {
    const mascot = join(process.cwd(), "public", "mascot");
    for (const file of readdirSync(mascot).filter((name) => name.endsWith("-bust.png"))) {
      expect(existsSync(join(process.cwd(), "public", festiveBecca(`/mascot/${file}`))), file).toBe(true);
    }
  });
});

describe("the name on the Christmas card", () => {
  it("uses the first name, tidied", () => {
    expect(christmasCardName("  jason Oamen ")).toBe("Jason");
    expect(christmasCardName("CHIOMA OKAFOR")).toBe("Chioma");
    expect(christmasCardName("ANNE-MARIE Obi")).toBe("Anne-Marie");
    expect(christmasCardName("DeBorah A")).toBe("DeBorah");
  });

  it("never prints an email address or an empty name", () => {
    expect(christmasCardName("someone@example.com")).toBe("");
    expect(christmasCardName(null)).toBe("");
  });
});

describe("the Becca on the card", () => {
  it("only offers pictures that exist", () => {
    for (const pose of CARD_POSES) expect(existsSync(join(process.cwd(), "public", pose.src))).toBe(true);
  });

  it("starts the same person on the same pose, and spreads people out", () => {
    expect(cardPoseFor("someone")).toBe(cardPoseFor("someone"));
    const counts = new Map<string, number>();
    for (let i = 0; i < 400; i++) {
      const { id } = cardPoseFor(`user-${i}`);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    expect(counts.size).toBe(CARD_POSES.length);
    for (const count of counts.values()) expect(count).toBeGreaterThan(50);
  });
});
