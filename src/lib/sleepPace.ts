import { dayKey, dayStart, shiftDay } from "./days";
import type { SleepSession } from "./types";

/**
 * "Is today's sleep running behind or ahead of usual?"
 *
 * Usual is the average sleep by this same time of day over the previous week.
 * The trigger points come from a child's real logs: day to day, sleep by a given
 * hour swings by about an hour either way, and midday gaps under about 1h 15m
 * made themselves up; from 1h 30m they mostly lasted to the end of the day.
 */
export const PACE = {
  /** Nothing is said before this hour: too little of the day has gone by to judge. */
  quietBeforeHour: 7,
  /** Earlier days averaged, and how many of them must be usable. */
  days: 7,
  minDays: 3,
  /** Minutes behind usual. */
  less: 90,
  muchLess: 150,
  /** Minutes ahead of usual. */
  more: 120,
  muchMore: 180,
  /** How long the message stays away after being hidden by hand. */
  hideMs: 60 * 60 * 1000,
} as const;

export type PaceLevel = "bit-less" | "much-less" | "bit-more" | "much-more";

/** Minutes asleep between two moments. A sleep still running counts up to `now`. */
function minutesAsleep(sessions: SleepSession[], from: number, to: number, now: number): number {
  let total = 0;
  for (const s of sessions) {
    const start = new Date(s.startTime).getTime();
    const end = s.endTime ? new Date(s.endTime).getTime() : now;
    total += Math.max(0, Math.min(end, to) - Math.max(start, from));
  }
  return total / 60000;
}

/**
 * Minutes of sleep so far today minus the usual amount by this time of day
 * (negative: behind). Null when it is too early or there is too little to compare with.
 */
export function sleepGapMinutes(all: SleepSession[], now: Date): number | null {
  if (now.getHours() < PACE.quietBeforeHour) return null;
  const sessions = all.filter((s) => !s.deletedAt);
  if (sessions.length === 0) return null;

  const today = dayKey(now);
  const nowMs = now.getTime();
  const elapsed = nowMs - dayStart(today).getTime();
  // The day tracking began is only partly logged, so comparisons start the day after.
  const firstDay = dayKey(new Date(sessions.reduce((min, s) => (s.startTime < min ? s.startTime : min), sessions[0].startTime)));
  // Days switched to "exclude from predictions" (every sleep that began that day is marked).
  const excludedDays = new Set(sessions.filter((s) => s.excluded).map((s) => dayKey(new Date(s.startTime))));

  const usual: number[] = [];
  for (let back = 1; back <= PACE.days; back++) {
    const key = shiftDay(today, -back);
    if (key <= firstDay || excludedDays.has(key)) continue;
    const start = dayStart(key).getTime();
    // A day with no sleep logged at all was not tracked, not sleepless.
    if (minutesAsleep(sessions, start, dayStart(shiftDay(key, 1)).getTime(), nowMs) === 0) continue;
    usual.push(minutesAsleep(sessions, start, start + elapsed, nowMs));
  }
  if (usual.length < PACE.minDays) return null;

  const soFar = minutesAsleep(sessions, nowMs - elapsed, nowMs, nowMs);
  return soFar - usual.reduce((sum, m) => sum + m, 0) / usual.length;
}

export function paceLevel(gapMinutes: number | null): PaceLevel | null {
  if (gapMinutes === null) return null;
  if (gapMinutes <= -PACE.muchLess) return "much-less";
  if (gapMinutes <= -PACE.less) return "bit-less";
  if (gapMinutes >= PACE.muchMore) return "much-more";
  if (gapMinutes >= PACE.more) return "bit-more";
  return null;
}

export function paceMessage(name: string, level: PaceLevel): string {
  const amount = {
    "bit-less": "a bit less",
    "much-less": "significantly less",
    "bit-more": "a bit more",
    "much-more": "significantly more",
  }[level];
  return `${name} is sleeping ${amount} than usual today`;
}

// Hiding the message is a choice made on one device, for one child, for an hour.
const HIDE_KEY = "sleep-tracker:pace-hidden:";

/** The moment until which the message stays hidden for this child (0 if it is not hidden). */
export function paceHiddenUntil(childId: string): number {
  try {
    const until = Number(localStorage.getItem(HIDE_KEY + childId));
    return Number.isFinite(until) ? until : 0;
  } catch {
    return 0;
  }
}

export function hidePace(childId: string, now: Date): number {
  const until = now.getTime() + PACE.hideMs;
  try {
    localStorage.setItem(HIDE_KEY + childId, String(until));
  } catch {
    // Storage unavailable: the message is still hidden until the card is next rebuilt.
  }
  return until;
}
