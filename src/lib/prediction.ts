import type { Child, SleepSession, SleepSlot } from "./types";

const AVG_DAYS_PER_MONTH = 30.4375;
const ROLLING_WINDOW_DAYS = 14;
const HALF_LIFE_DAYS = 5; // recency decay: an observation this many days old counts half as much
const GUARDRAIL_FACTOR = 0.4; // clamp to within +/-40% of the age baseline

export function ageInMonths(dateOfBirth: string, atDate: Date): number {
  const dob = new Date(dateOfBirth + "T00:00:00");
  const days = (atDate.getTime() - dob.getTime()) / (1000 * 60 * 60 * 24);
  return Math.max(0, days / AVG_DAYS_PER_MONTH);
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// --- Sleep classification: night sleep vs. naps, via each child's own bedtime/wake window ---

export function timeStringToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

function isNightTime(minutes: number, bedtimeMinutes: number, wakeMinutes: number): boolean {
  if (bedtimeMinutes > wakeMinutes) {
    // Typical case: the night window wraps past midnight (e.g. 19:30 -> 06:30).
    return minutes >= bedtimeMinutes || minutes < wakeMinutes;
  }
  // Unusual configuration (bedtime numerically before wake time) — treat as non-wrapping.
  return minutes >= bedtimeMinutes && minutes < wakeMinutes;
}

/** A sleep that begins up to this long before the set bedtime can still be the night's sleep (an early night). */
const EARLY_BEDTIME_MARGIN_MINUTES = 90;
/** ...but only once it has run this long, so a late catnap stays a nap. */
const EARLY_NIGHT_MIN_MINUTES = 120;

/** Minutes from one time of day forward to another, around the clock. */
function minutesForward(from: number, to: number): number {
  return (((to - from) % 1440) + 1440) % 1440;
}

/** Whether the span from `start` to `endMs` includes the given time of day. */
function coversTimeOfDay(start: Date, endMs: number, minutes: number): boolean {
  const at = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, minutes);
  if (at.getTime() < start.getTime()) at.setDate(at.getDate() + 1);
  return at.getTime() <= endMs;
}

/**
 * Night sleep is recognised by what it is, not only by the exact bedtime in Settings:
 *  - it starts inside the bedtime -> wake-time window, or
 *  - it runs through the middle of the night, whenever it began, or
 *  - it starts up to 90 minutes before bedtime and either has lasted 2 hours, or is still
 *    running with the day's naps already taken.
 * `napsAlreadyThatDay` is only needed for that last case (a sleep still in progress).
 */
export function isNightSession(
  session: SleepSession,
  child: Child,
  now: Date = new Date(),
  napsAlreadyThatDay?: number,
): boolean {
  const bedtimeMinutes = timeStringToMinutes(child.typicalBedtime);
  const wakeMinutes = timeStringToMinutes(child.typicalWakeTime);
  const start = new Date(session.startTime);
  const startMinutes = minutesOfDay(start);
  if (isNightTime(startMinutes, bedtimeMinutes, wakeMinutes)) return true;

  const endMs = session.endTime ? new Date(session.endTime).getTime() : now.getTime();
  const middleOfNight = (bedtimeMinutes + minutesForward(bedtimeMinutes, wakeMinutes) / 2) % 1440;
  if (coversTimeOfDay(start, endMs, middleOfNight)) return true;

  if (minutesForward(startMinutes, bedtimeMinutes) > EARLY_BEDTIME_MARGIN_MINUTES) return false;
  if ((endMs - start.getTime()) / 60000 >= EARLY_NIGHT_MIN_MINUTES) return true;
  return session.endTime === null && napsAlreadyThatDay !== undefined && napsAlreadyThatDay >= child.typicalNapCount;
}

/**
 * The calendar day a night session's *night* belongs to: a session starting
 * before the child's typical wake time is an early-morning continuation of
 * the previous night (e.g. a 1am resumption after a waking still belongs to
 * the night before). Naps don't need this — they never wrap midnight.
 */
function nightKeyFor(startTimeIso: string, wakeMinutes: number): string {
  const d = new Date(startTimeIso);
  if (minutesOfDay(d) < wakeMinutes) {
    return localDateKey(new Date(d.getTime() - 24 * 60 * 60 * 1000));
  }
  return localDateKey(d);
}

/** The day a session should be grouped under for review/exclusion/trends purposes. */
export function dayKeyForSession(session: SleepSession, child: Child): string {
  if (isNightSession(session, child)) {
    return nightKeyFor(session.startTime, timeStringToMinutes(child.typicalWakeTime));
  }
  return localDateKey(new Date(session.startTime));
}

function ordinalToNapSlot(index: number): SleepSlot {
  const capped = Math.min(Math.max(index, 0), 3);
  return (["nap1", "nap2", "nap3", "nap4"] as const)[capped];
}

/** Assigns each session a slot: naps are numbered by order within their day, capped at nap4; any night session is "bedtime". */
export function classifySessions(
  sortedSessions: SleepSession[],
  child: Child,
  now: Date = new Date(),
): Map<string, SleepSlot> {
  const slotBySessionId = new Map<string, SleepSlot>();
  const napsCountByDay = new Map<string, number>();
  for (const session of sortedSessions) {
    const dayKey = localDateKey(new Date(session.startTime));
    const priorToday = napsCountByDay.get(dayKey) ?? 0;
    if (isNightSession(session, child, now, priorToday)) {
      slotBySessionId.set(session.id, "bedtime");
    } else {
      slotBySessionId.set(session.id, ordinalToNapSlot(priorToday));
      napsCountByDay.set(dayKey, priorToday + 1);
    }
  }
  return slotBySessionId;
}

// --- Age-based baselines ---

interface AgeBracket<T> {
  maxAgeMonths: number; // upper bound, exclusive (Infinity for the last bracket)
  value: T;
}

function lookupBracket<T>(brackets: AgeBracket<T>[], ageMonths: number): T {
  const bracket = brackets.find((b) => ageMonths < b.maxAgeMonths);
  return (bracket ?? brackets[brackets.length - 1]).value;
}

// Wake window (time spent awake before the next sleep), minutes, midpoint of each spec'd range.
const WAKE_WINDOW_BASELINES: AgeBracket<number>[] = [
  { maxAgeMonths: 2, value: 52.5 }, // 45-60min
  { maxAgeMonths: 3, value: 75 }, // 60-90min
  { maxAgeMonths: 4, value: 105 }, // 1.5-2hr
  { maxAgeMonths: 6, value: 135 }, // 2-2.5hr
  { maxAgeMonths: 9, value: 180 }, // 2.5-3.5hr
  { maxAgeMonths: 12, value: 210 }, // 3-4hr
  { maxAgeMonths: 18, value: 270 }, // 4-5hr
  { maxAgeMonths: 24, value: 330 }, // 5-6hr
  { maxAgeMonths: 30, value: 360 }, // 5.5-6.5hr
  { maxAgeMonths: 36, value: 390 }, // 6-7hr
  { maxAgeMonths: Infinity, value: 390 }, // 6-7hr, typically bedtime-only
];

export function ageBaselineMinutes(ageMonths: number): number {
  return lookupBracket(WAKE_WINDOW_BASELINES, ageMonths);
}

// Night sleep duration baseline (total across the night), minutes.
const NIGHT_DURATION_BASELINES: AgeBracket<number>[] = [
  { maxAgeMonths: 2, value: 510 }, // ~8.5hr
  { maxAgeMonths: 4, value: 570 }, // ~9.5hr
  { maxAgeMonths: 6, value: 630 }, // ~10.5hr
  { maxAgeMonths: 12, value: 660 }, // ~11hr
  { maxAgeMonths: 24, value: 690 }, // ~11.5hr
  { maxAgeMonths: 36, value: 660 }, // ~11hr
  { maxAgeMonths: Infinity, value: 630 }, // ~10.5hr
];

// Nap duration baseline (a single typical nap), minutes, before per-slot adjustment below.
// The spec gives illustrative examples (nap1 ~60-90min, nap2 ~45-60min) rather than a full
// table; this approximates that pattern across ages rather than reproducing exact figures.
const NAP_DURATION_BASELINES: AgeBracket<number>[] = [
  { maxAgeMonths: 4, value: 60 },
  { maxAgeMonths: 9, value: 75 },
  { maxAgeMonths: 18, value: 75 },
  { maxAgeMonths: 36, value: 105 },
  { maxAgeMonths: Infinity, value: 90 },
];

const NAP_SLOT_ADJUSTMENT_MINUTES: Record<string, number> = {
  nap1: 15,
  nap2: 0,
  nap3: -15,
  nap4: -20,
};

const MIN_NAP_DURATION_MINUTES = 20;

function durationBaselineMinutes(ageMonths: number, slot: SleepSlot): number {
  if (slot === "bedtime") return lookupBracket(NIGHT_DURATION_BASELINES, ageMonths);
  const base = lookupBracket(NAP_DURATION_BASELINES, ageMonths);
  return Math.max(MIN_NAP_DURATION_MINUTES, base + NAP_SLOT_ADJUSTMENT_MINUTES[slot]);
}

// --- Shared rolling/recency-weighted average, outlier exclusion, blend, guardrail ---

interface Observation {
  slot: SleepSlot;
  minutes: number;
  observedAt: Date;
  excluded: boolean;
}

function recencyWeight(ageDays: number): number {
  return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
}

interface AverageResult {
  minutes: number | null;
  daysOfData: number;
}

function personalAverageForSlot(
  observations: Observation[],
  slot: SleepSlot,
  outlierBaseline: number,
  now: Date,
): AverageResult {
  const windowStart = now.getTime() - ROLLING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const daysWithAnyData = new Set<string>();
  let weightedSum = 0;
  let weightTotal = 0;

  for (const obs of observations) {
    const t = obs.observedAt.getTime();
    if (t < windowStart || t > now.getTime()) continue;
    if (obs.excluded) continue;

    daysWithAnyData.add(localDateKey(obs.observedAt));

    if (obs.slot !== slot) continue;
    if (obs.minutes < 10 || obs.minutes > 2 * outlierBaseline) continue;

    const ageDays = (now.getTime() - t) / (1000 * 60 * 60 * 24);
    const weight = recencyWeight(ageDays);
    weightedSum += obs.minutes * weight;
    weightTotal += weight;
  }

  return { minutes: weightTotal > 0 ? weightedSum / weightTotal : null, daysOfData: daysWithAnyData.size };
}

function blendWeights(daysOfData: number): { personal: number; baseline: number } {
  if (daysOfData >= 14) return { personal: 0.9, baseline: 0.1 };
  if (daysOfData >= 7) return { personal: 0.75, baseline: 0.25 };
  if (daysOfData >= 3) return { personal: 0.5, baseline: 0.5 };
  return { personal: 0.2, baseline: 0.8 };
}

function blendAndClamp(personalMinutes: number | null, baseline: number, daysOfData: number): number {
  const weights = blendWeights(daysOfData);
  const blended = personalMinutes !== null ? personalMinutes * weights.personal + baseline * weights.baseline : baseline;
  const min = baseline * (1 - GUARDRAIL_FACTOR);
  const max = baseline * (1 + GUARDRAIL_FACTOR);
  return Math.min(max, Math.max(min, blended));
}

// --- Algorithm A: wind-down time (when to put them down next) ---

export interface WindDownPrediction {
  slot: SleepSlot;
  wakeWindowMinutes: number;
  predictedTime: Date;
  lastWakeUpTime: Date;
  daysOfData: number;
}

function computeWakeWindowObservations(
  sortedSessions: SleepSession[],
  slotBySessionId: Map<string, SleepSlot>,
  child: Child,
): Observation[] {
  const wakeMinutes = timeStringToMinutes(child.typicalWakeTime);
  const nightsSeen = new Set<string>();
  const observations: Observation[] = [];
  for (let i = 0; i < sortedSessions.length; i++) {
    const session = sortedSessions[i];
    const slot = slotBySessionId.get(session.id)!;
    if (slot === "bedtime") {
      // A night is one unit: only the stretch awake before its first sleep is a "time awake
      // before bed". Going back to sleep after a night waking is not a bedtime.
      const nightKey = nightKeyFor(session.startTime, wakeMinutes);
      const resumed = nightsSeen.has(nightKey);
      nightsSeen.add(nightKey);
      if (resumed) continue;
    }
    if (i === 0) continue;
    const prev = sortedSessions[i - 1];
    if (!prev.endTime) continue;
    const minutes = (new Date(session.startTime).getTime() - new Date(prev.endTime).getTime()) / 60000;
    if (minutes <= 0) continue;
    observations.push({ slot, minutes, observedAt: new Date(session.startTime), excluded: session.excluded });
  }
  return observations;
}

/** The night is treated as over this long before the usual wake-up: an early riser is up for the day. */
const MORNING_STARTS_BEFORE_WAKE_MINUTES = 60;

/**
 * Awake in the night after night sleep: the next sleep is "back to sleep", which is not
 * something to suggest a time for. Night hours run from a little before bedtime to an hour
 * before the usual wake-up, and the waking has to belong to the night that is still going.
 */
function isNightWaking(child: Child, lastWakeUpTime: Date, now: Date): boolean {
  const nightStart = (timeStringToMinutes(child.typicalBedtime) - EARLY_BEDTIME_MARGIN_MINUTES + 1440) % 1440;
  const nightEnd = (timeStringToMinutes(child.typicalWakeTime) - MORNING_STARTS_BEFORE_WAKE_MINUTES + 1440) % 1440;
  if (!isNightTime(minutesOfDay(now), nightStart, nightEnd)) return false;
  if (!isNightTime(minutesOfDay(lastWakeUpTime), nightStart, nightEnd)) return false;
  const awakeMinutes = (now.getTime() - lastWakeUpTime.getTime()) / 60000;
  return awakeMinutes >= 0 && awakeMinutes < minutesForward(nightStart, nightEnd);
}

/** True while the child is awake in the night after night sleep (see isNightWaking). */
export function awakeInTheNight(child: Child, sessions: SleepSession[], now: Date = new Date()): boolean {
  const sorted = sessions
    .filter((s) => s.childId === child.id && !s.deletedAt)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  if (sorted.some((s) => s.endTime === null)) return false;
  const lastFinished = sorted.at(-1);
  if (!lastFinished?.endTime) return false;
  if (classifySessions(sorted, child, now).get(lastFinished.id) !== "bedtime") return false;
  return isNightWaking(child, new Date(lastFinished.endTime), now);
}

export function predictWindDown(
  child: Child,
  sessions: SleepSession[],
  now: Date = new Date(),
): WindDownPrediction | null {
  const sorted = sessions
    .filter((s) => s.childId === child.id && !s.deletedAt)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  const running = sorted.find((s) => s.endTime === null);
  if (running) return null; // no wind-down prediction while asleep — see predictEstimatedWake instead

  const lastFinished = [...sorted].reverse().find((s) => s.endTime !== null);
  if (!lastFinished?.endTime) return null;

  const lastWakeUpTime = new Date(lastFinished.endTime);
  const todayKey = localDateKey(lastWakeUpTime);
  const slotBySessionId = classifySessions(sorted, child, now);
  if (slotBySessionId.get(lastFinished.id) === "bedtime" && isNightWaking(child, lastWakeUpTime, now)) return null;
  const napsSoFarToday = sorted.filter(
    (s) => slotBySessionId.get(s.id) !== "bedtime" && localDateKey(new Date(s.startTime)) === todayKey,
  ).length;

  const slot: SleepSlot = napsSoFarToday < child.typicalNapCount ? ordinalToNapSlot(napsSoFarToday) : "bedtime";

  const ageMonths = ageInMonths(child.dateOfBirth, now);
  const baseline = ageBaselineMinutes(ageMonths);

  const observations = computeWakeWindowObservations(sorted, slotBySessionId, child);
  const { minutes: personalMinutes, daysOfData } = personalAverageForSlot(observations, slot, baseline, now);
  const wakeWindowMinutes = blendAndClamp(personalMinutes, baseline, daysOfData);

  return {
    slot,
    wakeWindowMinutes,
    predictedTime: new Date(lastWakeUpTime.getTime() + wakeWindowMinutes * 60000),
    lastWakeUpTime,
    daysOfData,
  };
}

// --- Algorithm B: estimated wake time (while asleep) ---

export interface EstimatedWakeRange {
  slot: SleepSlot;
  rangeStart: Date;
  rangeEnd: Date;
  daysOfData: number;
}

const DISPLAY_RANGE_FACTOR = 0.2; // +/-20% band around the point estimate, for display only

/** A past night only counts if its last sleep ended within this long of the usual wake-up time. */
const MORNING_WAKE_TOLERANCE_MINUTES = 150;
const MORNING_RANGE_MINUTES = 30; // +/- band around the morning estimate, for display only

/**
 * During night sleep the estimate is the usual time of the final morning wake-up, not a
 * length added to bedtime. A night is one unit however many times it was interrupted, so a
 * night waking does not make the next night look short, and going back to sleep after one
 * shows the same morning estimate again.
 */
function predictMorningWake(
  child: Child,
  sorted: SleepSession[],
  slotBySessionId: Map<string, SleepSlot>,
  running: SleepSession,
  now: Date,
): EstimatedWakeRange {
  const wakeSetting = timeStringToMinutes(child.typicalWakeTime);
  const tonight = nightKeyFor(running.startTime, wakeSetting);
  const windowStart = now.getTime() - ROLLING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  /** Midnight at the end of the calendar day a night is named after. */
  const morningOf = (nightKey: string) => {
    const d = new Date(nightKey + "T00:00:00");
    d.setDate(d.getDate() + 1);
    return d;
  };

  const daysWithAnyData = new Set<string>();
  const nights = new Map<string, { lastEnd: number; excluded: boolean }>();
  for (const s of sorted) {
    if (s.id === running.id || !s.endTime) continue;
    const start = new Date(s.startTime).getTime();
    if (start >= windowStart && start <= now.getTime() && !s.excluded) daysWithAnyData.add(localDateKey(new Date(start)));
    if (slotBySessionId.get(s.id) !== "bedtime") continue;
    const key = nightKeyFor(s.startTime, wakeSetting);
    if (key === tonight) continue;
    const night = nights.get(key) ?? { lastEnd: 0, excluded: false };
    night.lastEnd = Math.max(night.lastEnd, new Date(s.endTime).getTime());
    night.excluded = night.excluded || s.excluded;
    nights.set(key, night);
  }

  let weightedSum = 0;
  let weightTotal = 0;
  for (const [key, night] of nights) {
    if (night.excluded || night.lastEnd < windowStart || night.lastEnd > now.getTime()) continue;
    const wokeAt = (night.lastEnd - morningOf(key).getTime()) / 60000; // minutes after midnight
    // A night whose last logged sleep ended far from morning was cut short or not fully logged.
    if (Math.abs(wokeAt - wakeSetting) > MORNING_WAKE_TOLERANCE_MINUTES) continue;
    const weight = recencyWeight((now.getTime() - night.lastEnd) / (1000 * 60 * 60 * 24));
    weightedSum += wokeAt * weight;
    weightTotal += weight;
  }

  const daysOfData = daysWithAnyData.size;
  const weights = blendWeights(daysOfData);
  const personal = weightTotal > 0 ? weightedSum / weightTotal : null;
  const wakeMinutes = personal !== null ? personal * weights.personal + wakeSetting * weights.baseline : wakeSetting;
  // Back asleep close to (or after) the usual time: allow at least a short further stretch.
  const estimate = Math.max(
    morningOf(tonight).getTime() + wakeMinutes * 60000,
    new Date(running.startTime).getTime() + MIN_NAP_DURATION_MINUTES * 60000,
  );
  return {
    slot: "bedtime",
    rangeStart: new Date(estimate - MORNING_RANGE_MINUTES * 60000),
    rangeEnd: new Date(estimate + MORNING_RANGE_MINUTES * 60000),
    daysOfData,
  };
}

export function predictEstimatedWake(
  child: Child,
  sessions: SleepSession[],
  now: Date = new Date(),
): EstimatedWakeRange | null {
  const sorted = sessions
    .filter((s) => s.childId === child.id && !s.deletedAt)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  const running = sorted.find((s) => s.endTime === null);
  if (!running) return null;

  const slotBySessionId = classifySessions(sorted, child, now);
  const slot = slotBySessionId.get(running.id)!;
  if (slot === "bedtime") return predictMorningWake(child, sorted, slotBySessionId, running, now);

  // A nap: its usual length for this slot, added to when it started.
  const ageMonths = ageInMonths(child.dateOfBirth, now);
  const outlierBaseline = durationBaselineMinutes(ageMonths, slot);

  const durationObservations: Observation[] = [];
  for (const session of sorted) {
    if (!session.endTime || session.id === running.id) continue;
    const minutes = (new Date(session.endTime).getTime() - new Date(session.startTime).getTime()) / 60000;
    if (minutes <= 0) continue;
    durationObservations.push({
      slot: slotBySessionId.get(session.id)!,
      minutes,
      observedAt: new Date(session.startTime),
      excluded: session.excluded,
    });
  }

  const { minutes: personalMinutes, daysOfData } = personalAverageForSlot(
    durationObservations,
    slot,
    outlierBaseline,
    now,
  );
  const blended = blendAndClamp(personalMinutes, outlierBaseline, daysOfData);

  const start = new Date(running.startTime);
  const pointEstimate = start.getTime() + blended * 60000;
  const halfBand = blended * DISPLAY_RANGE_FACTOR * 60000;

  return {
    slot,
    rangeStart: new Date(pointEstimate - halfBand),
    rangeEnd: new Date(pointEstimate + halfBand),
    daysOfData,
  };
}

// --- Trends helper: night sleep is the sum of segments within a night, not the outer span ---

export function nightSleepTotalMinutes(sessions: SleepSession[], child: Child, nightDateKey: string): number {
  const wakeMinutes = timeStringToMinutes(child.typicalWakeTime);
  return sessions
    .filter(
      (s) =>
        s.childId === child.id &&
        !s.deletedAt &&
        !s.excluded &&
        s.endTime &&
        isNightSession(s, child) &&
        nightKeyFor(s.startTime, wakeMinutes) === nightDateKey,
    )
    .reduce((sum, s) => sum + (new Date(s.endTime!).getTime() - new Date(s.startTime).getTime()) / 60000, 0);
}
