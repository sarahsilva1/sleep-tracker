import { dayStart, dayEnd, minutesWithinDay } from "./days";
import { feedDurationSeconds, nursingSeconds } from "./db";
import type { SleepSession, Feed, Diaper } from "./types";

/** Sleeps that touch the given day at all (a sleep running past midnight belongs to both days). */
export function sessionsTouchingDay(sessions: SleepSession[], key: string, now: Date): SleepSession[] {
  const lo = dayStart(key).getTime();
  const hi = dayEnd(key).getTime();
  return sessions.filter((s) => {
    const start = new Date(s.startTime).getTime();
    const end = s.endTime ? new Date(s.endTime).getTime() : now.getTime();
    return start < hi && end > lo;
  });
}

export function feedsOnDay(feeds: Feed[], key: string): Feed[] {
  const lo = dayStart(key).toISOString();
  const hi = dayEnd(key).toISOString();
  return feeds.filter((f) => f.startTime >= lo && f.startTime < hi);
}

export function diapersOnDay(diapers: Diaper[], key: string): Diaper[] {
  const lo = dayStart(key).toISOString();
  const hi = dayEnd(key).toISOString();
  return diapers.filter((d) => d.time >= lo && d.time < hi);
}

export interface DaySummary {
  sleepMinutes: number; // only the part of each sleep inside this day
  sleepCount: number; // sleeps that started on this day
  feedCount: number;
  nursedSeconds: number;
  leftSeconds: number;
  rightSeconds: number;
  bottleOz: number;
  wet: number;
  dirty: number;
}

export function summarizeDay(
  sessions: SleepSession[],
  feeds: Feed[],
  diapers: Diaper[],
  key: string,
  now: Date,
): DaySummary {
  const lo = dayStart(key).toISOString();
  const hi = dayEnd(key).toISOString();
  const summary: DaySummary = {
    sleepMinutes: 0,
    sleepCount: 0,
    feedCount: 0,
    nursedSeconds: 0,
    leftSeconds: 0,
    rightSeconds: 0,
    bottleOz: 0,
    wet: 0,
    dirty: 0,
  };
  for (const s of sessionsTouchingDay(sessions, key, now)) {
    summary.sleepMinutes += minutesWithinDay(new Date(s.startTime), s.endTime ? new Date(s.endTime) : now, key);
    if (s.startTime >= lo && s.startTime < hi) summary.sleepCount++;
  }
  for (const f of feedsOnDay(feeds, key)) {
    summary.feedCount++;
    if (f.kind === "nursing") {
      const sides = nursingSeconds(f, now);
      summary.nursedSeconds += feedDurationSeconds(f, now);
      summary.leftSeconds += sides.left;
      summary.rightSeconds += sides.right;
    } else {
      summary.bottleOz += f.amountOz ?? 0;
    }
  }
  for (const d of diapersOnDay(diapers, key)) {
    if (d.kind === "wet") summary.wet++;
    else summary.dirty++;
  }
  return summary;
}
