import { daysEndingAt } from "./days";
import { summarizeDay } from "./events";
import type { SleepSession, Feed, Diaper } from "./types";

export interface DayStat {
  key: string;
  sleepHours: number; // sleep inside this day, midnight to midnight
  sleepCount: number;
  feedCount: number;
  diaperCount: number;
  /** Today: still in progress, so shown paler and left out of averages. */
  partial: boolean;
  /** Nothing at all was logged (for example, before tracking began): left out of averages. */
  empty: boolean;
}

/** One entry per day, oldest first, ending on `lastKey`. */
export function dailyStats(
  sessions: SleepSession[],
  feeds: Feed[],
  diapers: Diaper[],
  lastKey: string,
  days: number,
  now: Date,
  todayKey: string,
): DayStat[] {
  return daysEndingAt(lastKey, days).map((key) => {
    const s = summarizeDay(sessions, feeds, diapers, key, now);
    return {
      key,
      sleepHours: s.sleepMinutes / 60,
      sleepCount: s.sleepCount,
      feedCount: s.feedCount,
      diaperCount: s.wet + s.dirty,
      partial: key >= todayKey,
      empty: s.sleepMinutes === 0 && s.feedCount === 0 && s.wet + s.dirty === 0,
    };
  });
}

export interface Averages {
  fullDays: number;
  sleepHours: number;
  sleepCount: number;
  feedCount: number;
  diaperCount: number;
}

/** Averages over complete days that have something logged. */
export function averages(stats: DayStat[]): Averages {
  const full = stats.filter((s) => !s.partial && !s.empty);
  const mean = (pick: (s: DayStat) => number) => (full.length ? full.reduce((sum, s) => sum + pick(s), 0) / full.length : 0);
  return {
    fullDays: full.length,
    sleepHours: mean((s) => s.sleepHours),
    sleepCount: mean((s) => s.sleepCount),
    feedCount: mean((s) => s.feedCount),
    diaperCount: mean((s) => s.diaperCount),
  };
}
