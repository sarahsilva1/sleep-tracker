import { describe, expect, it } from "vitest";
import { sleepGapMinutes, paceLevel, paceMessage, PACE } from "../sleepPace";
import { dayStart, shiftDay } from "../days";
import type { SleepSession } from "../types";

const TODAY = "2026-12-05";
const at = (key: string, hours: number) => new Date(dayStart(key).getTime() + hours * 3600_000);

let n = 0;
function sleep(key: string, fromHour: number, toHour: number | null, extra: Partial<SleepSession> = {}): SleepSession {
  const start = at(key, fromHour).toISOString();
  return {
    id: `s${n++}`,
    childId: "c",
    startTime: start,
    endTime: toHour === null ? null : at(key, toHour).toISOString(),
    excluded: false,
    loggedBy: null,
    deletedAt: null,
    createdAt: start,
    updatedAt: start,
    ...extra,
  };
}

/** A usual day: asleep midnight to 6, then 9 to 11 and 13 to 15. Six hours by 8 AM, eight by noon, ten by 4 PM. */
const usualDay = (key: string) => [sleep(key, 0, 6), sleep(key, 9, 11), sleep(key, 13, 15)];
/** `days` usual days before today, plus one earlier day so the first of them is not "the day tracking began". */
const history = (days: number) => [
  sleep(shiftDay(TODAY, -(days + 1)), 20, 22),
  ...Array.from({ length: days }, (_, i) => usualDay(shiftDay(TODAY, -(i + 1)))).flat(),
];

describe("sleep pace", () => {
  it("compares sleep so far with the usual amount by the same time of day", () => {
    // Only 4h overnight and no morning nap: 4h by noon against the usual 8h.
    const sessions = [...history(7), sleep(TODAY, 0, 4)];
    expect(sleepGapMinutes(sessions, at(TODAY, 12))).toBeCloseTo(-240);
    // At 8 AM the same day is 2h behind (4h against 6h).
    expect(sleepGapMinutes(sessions, at(TODAY, 8))).toBeCloseTo(-120);
  });

  it("counts a sleep that is still running, up to now", () => {
    const sessions = [...history(7), sleep(TODAY, 0, 6), sleep(TODAY, 9, null)];
    expect(sleepGapMinutes(sessions, at(TODAY, 12))).toBeCloseTo(60);
  });

  it("says nothing before 7 AM", () => {
    const sessions = [...history(7), sleep(TODAY, 0, 1)];
    expect(sleepGapMinutes(sessions, at(TODAY, 6.9))).toBeNull();
    expect(sleepGapMinutes(sessions, at(TODAY, 7))).toBeCloseTo(-300);
  });

  it("needs at least three earlier days, not counting the day tracking began", () => {
    expect(sleepGapMinutes([...history(2), sleep(TODAY, 0, 4)], at(TODAY, 12))).toBeNull();
    expect(sleepGapMinutes([...history(3), sleep(TODAY, 0, 4)], at(TODAY, 12))).toBeCloseTo(-240);
    // Three days of history where the first is the day tracking began: only two usable.
    expect(sleepGapMinutes([...history(3).slice(1), sleep(TODAY, 0, 4)], at(TODAY, 12))).toBeNull();
  });

  it("leaves out excluded days, days with nothing logged, and deleted sleeps", () => {
    const base = history(7);
    // Yesterday was a wild day, but it is excluded.
    const yesterday = shiftDay(TODAY, -1);
    const onDay = (s: SleepSession, key: string) => {
      const t = new Date(s.startTime).getTime();
      return t >= dayStart(key).getTime() && t < dayStart(shiftDay(key, 1)).getTime();
    };
    const withExcluded = [
      ...base.map((s) => (onDay(s, yesterday) ? { ...s, excluded: true, endTime: at(yesterday, 23).toISOString() } : s)),
      ...usualDay(TODAY),
    ];
    expect(sleepGapMinutes(withExcluded, at(TODAY, 16))).toBeCloseTo(0);
    // A day with no sleep logged is skipped, not averaged in as zero.
    const twoDaysAgo = shiftDay(TODAY, -2);
    const withGap = [...base.filter((s) => !onDay(s, twoDaysAgo)), ...usualDay(TODAY)];
    expect(sleepGapMinutes(withGap, at(TODAY, 16))).toBeCloseTo(0);
    // A deleted sleep does not count.
    const withDeleted = [...base, ...usualDay(TODAY), sleep(TODAY, 15, 16, { deletedAt: at(TODAY, 16).toISOString() })];
    expect(sleepGapMinutes(withDeleted, at(TODAY, 16))).toBeCloseTo(0);
  });

  it("turns the gap into one of four messages, or none when on track", () => {
    expect(paceLevel(null)).toBeNull();
    expect(paceLevel(-(PACE.less - 1))).toBeNull();
    expect(paceLevel(-PACE.less)).toBe("bit-less");
    expect(paceLevel(-PACE.muchLess)).toBe("much-less");
    expect(paceLevel(PACE.more - 1)).toBeNull();
    expect(paceLevel(PACE.more)).toBe("bit-more");
    expect(paceLevel(PACE.muchMore)).toBe("much-more");
    expect(paceMessage("Max", "bit-less")).toBe("Max is sleeping a bit less than usual today");
    expect(paceMessage("Max", "much-more")).toBe("Max is sleeping significantly more than usual today");
  });
});
