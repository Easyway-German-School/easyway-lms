import type { BehaviourProfile } from "@/lib/learner-signals";
import { bestHours } from "@/lib/learner-signals";
import { lagosHour } from "@/lib/campus-notify-policy";

/**
 * WHEN TO ACTUALLY SEND SOMETHING TO THIS STUDENT.
 *
 * `bestHours()` already knows the reliable hours a student is awake and on
 * the portal. This is the other half: turning "hour 21 is good for them"
 * into an actual instant to schedule a message for. School time is Lagos
 * (see campus-notify-policy.ts — Africa/Lagos, UTC+1, no DST), and
 * `hourLocal` is collected off each student's own browser clock, so treating
 * it as Lagos time is the same assumption the rest of this codebase already
 * makes about where its students are.
 *
 * Returns `null` when there is not enough evidence to prefer any hour over
 * another (a newcomer, or a profile with no real rhythm) — the honest
 * answer is "send now", not a confident-looking guess.
 */
export function nextGoodSendTime(profile: BehaviourProfile, from: Date = new Date()): Date | null {
  const hours = bestHours(profile);
  if (hours.length === 0) return null;

  const nowHour = lagosHour(from);
  let soonest: number | null = null;
  for (const target of hours) {
    const delta = (target - nowHour + 24) % 24;
    if (soonest === null || delta < soonest) soonest = delta;
  }
  if (soonest === null) return null;
  return new Date(from.getTime() + soonest * 3_600_000);
}
