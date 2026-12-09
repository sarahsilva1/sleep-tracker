import { describe, expect, it } from "vitest";
import { classifySessions, predictEstimatedWake, predictWindDown } from "../prediction";
import type { Child, SleepSession } from "../types";

/** A toddler with a steady day: bed about 7 PM, up about 6:30 AM, one nap at noon. */
const toddler: Child = {
  id: "c",
  name: "Jack",
  dateOfBirth: "2025-04-06",
  avatar: null,
  typicalBedtime: "19:00",
  typicalWakeTime: "06:30",
  typicalNapCount: 1,
  hidden: false,
  predictionsEnabled: true,
  trackFeeds: false,
  trackDiapers: false,
  deletedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
} as Child;

let n = 0;
const at = (local: string) => new Date(local);
function sleep(start: string, end: string | null, extra: Partial<SleepSession> = {}): SleepSession {
  return {
    id: `s${n++}`,
    childId: "c",
    startTime: at(start).toISOString(),
    endTime: end ? at(end).toISOString() : null,
    excluded: false,
    loggedBy: null,
    deletedAt: null,
    createdAt: at(start).toISOString(),
    updatedAt: at(start).toISOString(),
    ...extra,
  };
}
const clock = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const midpoint = (r: { rangeStart: Date; rangeEnd: Date }) => new Date((r.rangeStart.getTime() + r.rangeEnd.getTime()) / 2);
const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** The week from the report: regular nights, two early bedtimes, and a waking at 3:40 AM on the last night. */
function week(lastNightBroken: boolean): SleepSession[] {
  return [
    sleep("2026-12-02T19:00", "2026-12-03T06:20"),
    sleep("2026-12-03T12:00", "2026-12-03T13:10"),
    sleep("2026-12-03T19:15", "2026-12-04T06:35"),
    sleep("2026-12-04T12:05", "2026-12-04T13:05"),
    sleep("2026-12-04T18:35", "2026-12-05T06:40"), // early night
    sleep("2026-12-05T12:00", "2026-12-05T13:15"),
    sleep("2026-12-05T18:55", "2026-12-06T06:10"), // early night
    sleep("2026-12-06T06:20", "2026-12-06T07:00"), // dozed off again before getting up
    sleep("2026-12-06T12:05", "2026-12-06T13:40"),
    sleep("2026-12-06T19:00", "2026-12-07T06:30"),
    sleep("2026-12-07T12:05", "2026-12-07T13:40"),
    ...(lastNightBroken
      ? [sleep("2026-12-07T19:00", "2026-12-08T03:40"), sleep("2026-12-08T04:05", "2026-12-08T06:45")]
      : [sleep("2026-12-07T19:00", "2026-12-08T06:45")]),
    sleep("2026-12-08T12:05", "2026-12-08T13:15"),
  ];
}

describe("night sleep", () => {
  it("estimates the morning wake-up from the usual wake-up time, not from one broken night", () => {
    const now = at("2026-12-08T20:54");
    const tonight = sleep("2026-12-08T19:10", null);
    const broken = midpoint(predictEstimatedWake(toddler, [...week(true), tonight], now)!);
    const unbroken = midpoint(predictEstimatedWake(toddler, [...week(false), tonight], now)!);
    // Around 6:40 on the 9th either way: last night's waking makes no difference.
    expect(broken.getDate()).toBe(9);
    expect(minutesOfDay(broken)).toBeGreaterThan(6 * 60 + 20);
    expect(minutesOfDay(broken)).toBeLessThan(7 * 60);
    expect(clock(broken)).toBe(clock(unbroken));
  });

  it("shows the same morning estimate after going back to sleep from a night waking", () => {
    const earlier = [...week(true)];
    const first = sleep("2026-12-08T19:10", null);
    const before = midpoint(predictEstimatedWake(toddler, [...earlier, first], at("2026-12-08T22:00"))!);
    const woke = { ...first, endTime: at("2026-12-09T02:50").toISOString() };
    const back = sleep("2026-12-09T03:15", null);
    const after = midpoint(predictEstimatedWake(toddler, [...earlier, woke, back], at("2026-12-09T03:30"))!);
    expect(clock(after)).toBe(clock(before));
    expect(after.getDate()).toBe(9);
  });

  it("counts a night that began before the set bedtime, and a sleep in progress once naps are done", () => {
    const sessions = week(true);
    const slots = classifySessions(sessions, toddler, at("2026-12-08T20:00"));
    const earlyNights = sessions.filter((s) => [18].includes(at(s.startTime).getHours()));
    expect(earlyNights).toHaveLength(2);
    for (const s of earlyNights) expect(slots.get(s.id)).toBe("bedtime");
    // Asleep at 6:40 PM with the day's nap already taken: that is the night, and the estimate is the morning.
    const early = sleep("2026-12-08T18:40", null);
    const estimate = midpoint(predictEstimatedWake(toddler, [...sessions, early], at("2026-12-08T18:50"))!);
    expect(estimate.getDate()).toBe(9);
    expect(estimate.getHours()).toBe(6);
  });

  it("keeps a short sleep before bedtime as a nap", () => {
    const baby = { ...toddler, typicalBedtime: "19:30", typicalNapCount: 4 } as Child;
    const catnap = sleep("2026-12-08T18:05", "2026-12-08T18:35");
    const sessions = [...week(false), catnap];
    expect(classifySessions(sessions, baby, at("2026-12-08T18:40")).get(catnap.id)).not.toBe("bedtime");
  });

  it("ignores a night whose last logged sleep ended in the small hours, and excluded nights", () => {
    const now = at("2026-12-08T20:54");
    const tonight = sleep("2026-12-08T19:10", null);
    const usual = clock(midpoint(predictEstimatedWake(toddler, [...week(false), tonight], now)!));
    // Last night logged only up to the 3:40 waking: not a morning wake-up, so it is left out.
    const cutShort = week(true).filter((s) => at(s.startTime).getTime() !== at("2026-12-08T04:05").getTime());
    const withCutShort = midpoint(predictEstimatedWake(toddler, [...cutShort, tonight], now)!);
    expect(withCutShort.getHours()).toBe(6);
    // A wildly late morning on an excluded night changes nothing.
    const excludedLate = week(false).map((s) =>
      at(s.startTime).getTime() === at("2026-12-07T19:00").getTime()
        ? { ...s, endTime: at("2026-12-08T08:55").toISOString(), excluded: true }
        : s,
    );
    const withExcluded = midpoint(predictEstimatedWake(toddler, [...excludedLate, tonight], now)!);
    expect(Math.abs(minutesOfDay(withExcluded) - (Number(usual.split(":")[0]) * 60 + Number(usual.split(":")[1])))).toBeLessThan(6);
  });

  it("does not treat the gap after a night waking as a time awake before bed", () => {
    // Awake since the nap ended at 1:15 PM on the 8th; the next sleep is bedtime.
    const now = at("2026-12-08T17:00");
    const broken = predictWindDown(toddler, week(true), now)!;
    const unbroken = predictWindDown(toddler, week(false), now)!;
    expect(broken.slot).toBe("bedtime");
    // About 5h 45m awake before bed, so sleepy time is near 7 PM, not dragged early by a 25-minute waking.
    expect(broken.predictedTime.getHours()).toBeGreaterThanOrEqual(18);
    expect(Math.abs(broken.wakeWindowMinutes - unbroken.wakeWindowMinutes)).toBeLessThan(1);
  });
});

describe("night wakings", () => {
  // The week up to the 3:40 AM waking on the 8th.
  const upToWaking = () => week(true).filter((s) => at(s.startTime).getTime() <= at("2026-12-07T19:00").getTime());

  it("suggests nothing while awake in the night", () => {
    expect(predictWindDown(toddler, upToWaking(), at("2026-12-08T03:50"))).toBeNull();
    expect(predictWindDown(toddler, upToWaking(), at("2026-12-08T05:20"))).toBeNull();
  });

  it("suggests nothing after waking shortly after bedtime", () => {
    const falseStart = [...week(false), sleep("2026-12-08T19:05", "2026-12-08T19:40")];
    expect(predictWindDown(toddler, falseStart, at("2026-12-08T19:50"))).toBeNull();
  });

  it("starts suggesting the first nap again from an hour before the usual wake-up", () => {
    // Still up at 5:30: that is an early start to the day, counted from when he woke.
    const early = predictWindDown(toddler, upToWaking(), at("2026-12-08T05:30"))!;
    expect(early.slot).toBe("nap1");
    expect(early.lastWakeUpTime.getTime()).toBe(at("2026-12-08T03:40").getTime());
    // An ordinary morning wake-up gets its nap suggestion straight away.
    const morning = predictWindDown(toddler, week(true).slice(0, -1), at("2026-12-08T06:50"))!;
    expect(morning.slot).toBe("nap1");
  });

  it("still suggests bedtime during the day, and is not silenced by an old night", () => {
    expect(predictWindDown(toddler, week(true), at("2026-12-08T17:00"))!.slot).toBe("bedtime");
    // Nothing logged since a waking 24 hours ago: that one does not count as tonight's.
    expect(predictWindDown(toddler, upToWaking(), at("2026-12-09T03:50"))).not.toBeNull();
  });
});

describe("naps", () => {
  it("still estimates a nap's end from the usual nap length", () => {
    const nap = sleep("2026-12-09T12:00", null);
    const sessions = [...week(false), sleep("2026-12-08T19:00", "2026-12-09T06:35"), nap];
    const estimate = midpoint(predictEstimatedWake(toddler, sessions, at("2026-12-09T12:20"))!);
    expect(estimate.getDate()).toBe(9);
    expect(estimate.getHours()).toBe(13);
  });
});
