import { dayKey, shiftDay } from "./days";
import type { SleepSession } from "./types";

const DAYS = 7;
const MIN_DAYS_WITH_SLEEPS = 5;
const MIN_SLEEPS_PER_DAY = 3;
const MIN_GAPS = 12;
/** Awake stretches outside this range are skipped: too short to be a real gap, or a missed log. */
const MIN_GAP_MIN = 20;
const MAX_GAP_MIN = 5 * 60;
/** How much awake stretches may vary (standard deviation ÷ average) and still count as regular. */
const MAX_VARIATION = 0.45;

/**
 * Whether the last week of sleep is steady enough for predictions to be
 * worth offering: sleep logged on most days, and awake stretches between
 * sleeps that are reasonably alike.
 */
export function sleepLooksRegular(sessions: SleepSession[], now: Date): boolean {
  const today = dayKey(now);
  const firstDay = shiftDay(today, -DAYS);
  const recent = sessions
    .filter((s) => !s.deletedAt && s.endTime && !s.excluded)
    .filter((s) => {
      const key = dayKey(new Date(s.startTime));
      return key >= firstDay && key < today;
    })
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  const perDay = new Map<string, number>();
  for (const s of recent) {
    const key = dayKey(new Date(s.startTime));
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  const goodDays = [...perDay.values()].filter((n) => n >= MIN_SLEEPS_PER_DAY).length;
  if (goodDays < MIN_DAYS_WITH_SLEEPS) return false;

  const gaps: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const gap = (new Date(recent[i].startTime).getTime() - new Date(recent[i - 1].endTime!).getTime()) / 60000;
    if (gap >= MIN_GAP_MIN && gap <= MAX_GAP_MIN) gaps.push(gap);
  }
  if (gaps.length < MIN_GAPS) return false;

  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const variance = gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length;
  return Math.sqrt(variance) / mean <= MAX_VARIATION;
}

const DISMISS_KEY = "sleep-tracker:predictions-offer-dismissed:";
const ASK_AGAIN_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

export function offerDismissed(childId: string, now: Date): boolean {
  const at = Number(localStorage.getItem(DISMISS_KEY + childId));
  return Number.isFinite(at) && at > 0 && now.getTime() - at < ASK_AGAIN_AFTER_MS;
}

export function dismissOffer(childId: string): void {
  localStorage.setItem(DISMISS_KEY + childId, String(Date.now()));
}
