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

/**
 * Where a baby awake for `awakeMinutes` is in the window:
 *  - "early": plenty of time left; a quiet reminder of the range.
 *  - "ending": the last 15 minutes; time to start settling, before the baby is overtired.
 *  - "past": beyond the top of the range; the baby may already be overtired.
 */
export type WakeWindowStage = "early" | "ending" | "past";

export function wakeWindowStage(w: WakeWindow, awakeMinutes: number): WakeWindowStage {
  if (awakeMinutes >= w.max) return "past";
  if (awakeMinutes >= w.max - WAKE_WINDOW_NEAR_MINUTES) return "ending";
  return "early";
}

export function wakeWindowLine(w: WakeWindow, stage: WakeWindowStage = "early"): string {
  if (stage === "ending") return "Wake window ending soon";
  if (stage === "past") return "Past the usual wake window";
  return `${w.custom ? "Wake window" : "Wake window at this age"}: ${wakeWindowRangeText(w)}`;
}

// --- Settling tips: a reminder for a tired parent, not medical advice ---

/** Swaddling stops once a baby may roll, so that tip is only shown to about two months. */
const SWADDLE_MAX_AGE_DAYS = 61;

/** A run of text, bold or plain. Tips mark their key words with **double asterisks**. */
export interface TextRun {
  text: string;
  bold: boolean;
}

/** Splits "**Swaddle snugly**, with hips loose" into bold and plain runs. */
export function textRuns(marked: string): TextRun[] {
  return marked
    .split("**")
    .map((text, i) => ({ text, bold: i % 2 === 1 }))
    .filter((run) => run.text !== "");
}

export interface SettlingTips {
  /** Each tip, with its key words wrapped in ** for scanning. */
  tips: string[];
  /** Set apart at the end: when to call the doctor. */
  doctor: string;
}

export function settlingTips(child: Pick<Child, "name" | "dateOfBirth">, now: Date): SettlingTips {
  const name = child.name;
  const ageDays = (now.getTime() - new Date(child.dateOfBirth + "T00:00:00").getTime()) / (24 * 60 * 60 * 1000);
  const tips = [
    "**Dim the room and cut stimulation:** lights low, white noise on, no talking or eye contact.",
    ...(ageDays < SWADDLE_MAX_AGE_DAYS
      ? ["**Swaddle snugly**, with hips loose and arms in, until there are signs of rolling."]
      : []),
    "**Hold on the side or tummy** in your arms only, while you're awake. **Always on the back to sleep.** Firm, rhythmic patting or swaying works better than gentle rocking.",
    "**Shush steadily**, or use steady white noise about as loud as a shower, not right at the ear.",
    `**Offer a pacifier** or a clean finger to suck. ${name} may want to suck even after a feed.`,
    `**Try a short walk or a baby carrier** if ${name} stays wound up. Movement often works when rocking doesn't.`,
    `**Reset if you're both tense.** If ${name} is still screaming after 20 minutes, a brief break (a few minutes in the crib while you breathe) can help, and so can handing ${name} to someone else.`,
  ];
  return {
    tips,
    doctor: `If ${name} can't settle for long stretches, seems in pain, or cries in a way that sounds different from usual, **call the doctor**.`,
  };
}
