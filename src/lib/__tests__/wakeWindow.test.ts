import { describe, expect, it } from "vitest";
import { ageWakeWindow, settlingTips, textRuns, wakeWindowFor, wakeWindowLine, wakeWindowRangeText, wakeWindowStage } from "../wakeWindow";
import { awakeInTheNight } from "../prediction";
import type { Child, SleepSession } from "../types";

const now = new Date("2026-12-14T10:00:00");
const bornDaysAgo = (days: number) => {
  const d = new Date(now.getTime() - days * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const baby = (extra: Partial<Child> = {}): Child =>
  ({
    id: "c",
    name: "Max",
    dateOfBirth: bornDaysAgo(34),
    typicalBedtime: "19:00",
    typicalWakeTime: "06:30",
    typicalNapCount: 4,
    predictionsEnabled: false,
    ...extra,
  }) as Child;

describe("wake window reminder", () => {
  it("gives the usual range for each age and stops at the first birthday", () => {
    const at = (days: number) => ageWakeWindow(bornDaysAgo(days), now);
    expect(at(10)).toEqual({ min: 30, max: 60 }); // 0-4 weeks
    expect(at(34)).toEqual({ min: 60, max: 90 }); // 1-3 months
    expect(at(100)).toEqual({ min: 75, max: 120 }); // 3-4 months
    expect(at(150)).toEqual({ min: 120, max: 150 }); // 4-6 months
    expect(at(220)).toEqual({ min: 120, max: 180 }); // 6-9 months
    expect(at(320)).toEqual({ min: 180, max: 240 }); // 9-12 months
    expect(at(370)).toBeNull();
  });

  it("is for babies under one with predictions off, unless switched off", () => {
    expect(wakeWindowFor(baby(), now)).toEqual({ min: 60, max: 90, custom: false });
    expect(wakeWindowFor(baby({ predictionsEnabled: true }), now)).toBeNull();
    expect(wakeWindowFor(baby({ wakeWindowReminder: false }), now)).toBeNull();
    expect(wakeWindowFor(baby({ dateOfBirth: bornDaysAgo(400) }), now)).toBeNull();
  });

  it("uses a range set by hand in place of the age table", () => {
    const custom = wakeWindowFor(baby({ wakeWindowMin: 50, wakeWindowMax: 75 }), now)!;
    expect(custom).toEqual({ min: 50, max: 75, custom: true });
    expect(wakeWindowLine(custom)).toBe("Wake window: 50–75 min");
    // Half a range is not a range.
    expect(wakeWindowFor(baby({ wakeWindowMin: 50, wakeWindowMax: null }), now)!.custom).toBe(false);
  });

  it("words the line in minutes, or hours for longer windows", () => {
    expect(wakeWindowLine(wakeWindowFor(baby(), now)!)).toBe("Wake window at this age: 60–90 min");
    expect(wakeWindowRangeText({ min: 75, max: 120 })).toBe("1h 15m–2h");
    expect(wakeWindowRangeText({ min: 180, max: 240 })).toBe("3h–4h");
  });

  it("moves from a quiet reminder to ending soon in the last 15 minutes, then to past", () => {
    const range = wakeWindowFor(baby(), now)!; // 60-90 min
    expect(wakeWindowStage(range, 74)).toBe("early");
    expect(wakeWindowStage(range, 75)).toBe("ending");
    expect(wakeWindowStage(range, 89)).toBe("ending");
    expect(wakeWindowStage(range, 90)).toBe("past");
    expect(wakeWindowLine(range, "ending")).toBe("Wake window ending soon");
    expect(wakeWindowLine(range, "past")).toBe("Past the usual wake window");
  });

  it("words the settling tips with the child's name, and drops swaddling after about two months", () => {
    const plain = (t: string) => textRuns(t).map((r) => r.text).join("");
    const newborn = settlingTips({ name: "Max", dateOfBirth: bornDaysAgo(34) }, now);
    expect(newborn.tips).toHaveLength(7);
    expect(newborn.tips.some((t) => plain(t).startsWith("Swaddle snugly"))).toBe(true);
    expect(newborn.tips.some((t) => plain(t).includes("Always on the back to sleep"))).toBe(true);
    expect(plain(newborn.doctor)).toContain("If Max can't settle");
    // No pronouns to get wrong.
    expect([...newborn.tips, newborn.doctor].join(" ")).not.toMatch(/\b(he|him|his|she|her)\b/i);
    const older = settlingTips({ name: "Max", dateOfBirth: bornDaysAgo(120) }, now);
    expect(older.tips).toHaveLength(6);
    expect(older.tips.some((t) => plain(t).startsWith("Swaddle"))).toBe(false);
  });

  it("marks key words in each tip for scanning", () => {
    expect(textRuns("**Swaddle snugly**, with hips loose.")).toEqual([
      { text: "Swaddle snugly", bold: true },
      { text: ", with hips loose.", bold: false },
    ]);
    const { tips, doctor } = settlingTips({ name: "Max", dateOfBirth: bornDaysAgo(34) }, now);
    // Every tip opens with its key words, and none is bold from end to end.
    for (const tip of tips) {
      const runs = textRuns(tip);
      expect(runs[0].bold).toBe(true);
      expect(runs.some((r) => !r.bold)).toBe(true);
    }
    expect(textRuns(doctor).filter((r) => r.bold).map((r) => r.text)).toEqual(["call the doctor"]);
  });

  it("can tell a night waking from being up for the day", () => {
    const sleep = (start: string, end: string): SleepSession => ({
      id: start,
      childId: "c",
      startTime: new Date(start).toISOString(),
      endTime: new Date(end).toISOString(),
      excluded: false,
      loggedBy: null,
      deletedAt: null,
      createdAt: start,
      updatedAt: start,
    });
    const night = [sleep("2026-12-13T19:30", "2026-12-14T02:10")];
    expect(awakeInTheNight(baby(), night, new Date("2026-12-14T02:30"))).toBe(true);
    const morning = [...night, sleep("2026-12-14T02:50", "2026-12-14T06:40")];
    expect(awakeInTheNight(baby(), morning, new Date("2026-12-14T07:00"))).toBe(false);
    const afterNap = [...morning, sleep("2026-12-14T08:00", "2026-12-14T09:00")];
    expect(awakeInTheNight(baby(), afterNap, new Date("2026-12-14T09:30"))).toBe(false);
  });
});
