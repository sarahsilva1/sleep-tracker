import { ageInMonths } from "./prediction";
import { formatDuration } from "./format";
import type { Child } from "./types";

/**
 * A quiet reminder of how long a baby of this age can usually stay awake.
 *
 * No health body publishes wake windows; the figures below are the ranges that
 * sleep consultants' charts most commonly give, which is why each child's range
 * can be adjusted in Settings. Shown for children under a year old who have
 * sleep predictions off (with predictions on, "Sleepy time near…" does this job
 * from the child's own pattern).
 */

/** The reminder stops at the first birthday. */
export const WAKE_WINDOW_MAX_AGE_MONTHS = 12;
/** The line becomes more prominent this long before the top of the range. */
export const WAKE_WINDOW_NEAR_MINUTES = 15;

export interface WakeWindow {
  min: number; // minutes
  max: number;
  /** Set by hand in Settings, as opposed to taken from the age table. */
  custom: boolean;
}

const BY_AGE: { beforeDays: number; min: number; max: number }[] = [
  { beforeDays: 28, min: 30, max: 60 }, // 0-4 weeks
  { beforeDays: 91, min: 60, max: 90 }, // 1-3 months
  { beforeDays: 122, min: 75, max: 120 }, // 3-4 months
  { beforeDays: 183, min: 120, max: 150 }, // 4-6 months
  { beforeDays: 274, min: 120, max: 180 }, // 6-9 months
  { beforeDays: 366, min: 180, max: 240 }, // 9-12 months
];

/** The usual range for a baby born on `dateOfBirth`, or null from the first birthday on. */
export function ageWakeWindow(dateOfBirth: string, now: Date): { min: number; max: number } | null {
  if (ageInMonths(dateOfBirth, now) >= WAKE_WINDOW_MAX_AGE_MONTHS) return null;
  const days = (now.getTime() - new Date(dateOfBirth + "T00:00:00").getTime()) / (24 * 60 * 60 * 1000);
  const band = BY_AGE.find((b) => days < b.beforeDays) ?? BY_AGE[BY_AGE.length - 1];
  return { min: band.min, max: band.max };
}

/** Whether this child could have the reminder at all (under one year old). */
export function wakeWindowApplies(child: Child, now: Date): boolean {
  return ageInMonths(child.dateOfBirth, now) < WAKE_WINDOW_MAX_AGE_MONTHS;
}

/** The range to show for this child right now, or null if the reminder is not for them. */
export function wakeWindowFor(child: Child, now: Date): WakeWindow | null {
  if (child.predictionsEnabled || child.wakeWindowReminder === false) return null;
  const usual = ageWakeWindow(child.dateOfBirth, now);
  if (!usual) return null;
  const min = child.wakeWindowMin ?? null;
  const max = child.wakeWindowMax ?? null;
  if (min !== null && max !== null && max >= min) return { min, max, custom: true };
  return { ...usual, custom: false };
}

/** "60–90 min", or "1h 15m–2h" once hours are involved. */
export function wakeWindowRangeText(w: { min: number; max: number }): string {
  if (w.max < 120) return `${w.min}–${w.max} min`;
  return `${formatDuration(w.min)}–${formatDuration(w.max)}`;
}

export function wakeWindowLine(w: WakeWindow): string {
  return `${w.custom ? "Wake window" : "Wake window at this age"}: ${wakeWindowRangeText(w)}`;
}

/** Within 15 minutes of the top of the range, or past it. */
export function wakeWindowIsNear(w: WakeWindow, awakeMinutes: number): boolean {
  return awakeMinutes >= w.max - WAKE_WINDOW_NEAR_MINUTES;
}
