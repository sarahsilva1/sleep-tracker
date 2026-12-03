/**
 * A "day" everywhere in the app runs from 12:00 AM to 12:00 AM on the
 * phone's clock, for sleep, feeds and diapers alike.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD for the local calendar day containing `date`. */
export function dayKey(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayStart(key: string): Date {
  return new Date(key + "T00:00:00");
}

/** Midnight at the end of the day (handles 23- and 25-hour days around clock changes). */
export function dayEnd(key: string): Date {
  const d = dayStart(key);
  d.setDate(d.getDate() + 1);
  return d;
}

export function shiftDay(key: string, deltaDays: number): string {
  const d = dayStart(key);
  d.setDate(d.getDate() + deltaDays);
  return dayKey(d);
}

/** The `count` days ending on (and including) `lastKey`, oldest first. */
export function daysEndingAt(lastKey: string, count: number): string[] {
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) keys.push(shiftDay(lastKey, -i));
  return keys;
}

/** Minutes of the span [start, end) that fall inside the given day. */
export function minutesWithinDay(start: Date, end: Date, key: string): number {
  const lo = Math.max(start.getTime(), dayStart(key).getTime());
  const hi = Math.min(end.getTime(), dayEnd(key).getTime());
  return Math.max(0, (hi - lo) / 60000);
}

/** Position of a moment within its day, 0 (midnight) to 1 (next midnight). */
export function fractionOfDay(moment: Date, key: string): number {
  const start = dayStart(key).getTime();
  const length = dayEnd(key).getTime() - start;
  return Math.min(1, Math.max(0, (moment.getTime() - start) / length));
}
