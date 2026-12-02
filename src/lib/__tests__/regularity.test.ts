import { expect, it } from "vitest";
import { sleepLooksRegular } from "../regularity";
import { dayStart, shiftDay, dayKey } from "../days";
import type { SleepSession } from "../types";

const now = new Date(dayStart("2026-12-02").getTime() + 12 * 3600_000);

function week(awakeMinutes: (i: number) => number): SleepSession[] {
  const sessions: SleepSession[] = [];
  let i = 0;
  for (let d = 7; d >= 1; d--) {
    let t = dayStart(shiftDay(dayKey(now), -d)).getTime() + 7 * 3600_000;
    for (let n = 0; n < 4; n++) {
      t += awakeMinutes(i++) * 60000;
      const start = new Date(t).toISOString();
      t += 60 * 60000;
      sessions.push({ id: `s${i}`, childId: "c", startTime: start, endTime: new Date(t).toISOString(), excluded: false, loggedBy: null, deletedAt: null, createdAt: start, updatedAt: start });
    }
  }
  return sessions;
}

it("offers predictions when awake stretches are steady across the week", () => {
  expect(sleepLooksRegular(week((i) => 85 + (i % 3) * 10), now)).toBe(true);
});

it("holds back when awake stretches are all over the place", () => {
  expect(sleepLooksRegular(week((i) => [25, 200, 40, 280, 30, 150][i % 6]), now)).toBe(false);
});

it("holds back when there are only a couple of days of sleep logged", () => {
  expect(sleepLooksRegular(week(() => 90).slice(-8), now)).toBe(false);
});
