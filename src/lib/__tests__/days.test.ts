import { beforeEach, describe, expect, it } from "vitest";
import { db, createChild, startNursing, tapNursingSide, finishNursing, resumeNursing, setNursingStart, addPastNursing, nursingSeconds, feedDurationSeconds } from "../db";
import { summarizeDay, sessionsTouchingDay } from "../events";
import { dailyStats, averages } from "../trends";
import { dayKey, dayStart } from "../days";
import type { SleepSession, Feed, Diaper } from "../types";

// Built from local time so the tests hold in any timezone.
const local = (key: string, h: number, m = 0) => {
  const d = dayStart(key);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const sleep = (id: string, start: string, end: string | null): SleepSession => ({
  id,
  childId: "c",
  startTime: start,
  endTime: end,
  excluded: false,
  loggedBy: null,
  deletedAt: null,
  createdAt: start,
  updatedAt: start,
});

describe("days run midnight to midnight", () => {
  const overnight = sleep("s1", local("2026-11-16", 21, 30), local("2026-11-17", 4, 0));
  const nap = sleep("s2", local("2026-11-17", 9, 0), local("2026-11-17", 10, 15));
  const now = new Date(local("2026-11-17", 12, 0));

  it("splits an overnight sleep between the two days it touches", () => {
    const monday = summarizeDay([overnight, nap], [], [], "2026-11-16", now);
    const tuesday = summarizeDay([overnight, nap], [], [], "2026-11-17", now);
    expect(monday.sleepMinutes).toBe(150); // 9:30 PM to midnight
    expect(tuesday.sleepMinutes).toBe(240 + 75); // midnight to 4 AM, plus the nap
    // Each sleep is counted once, on the day it started.
    expect(monday.sleepCount).toBe(1);
    expect(tuesday.sleepCount).toBe(1);
    expect(sessionsTouchingDay([overnight, nap], "2026-11-17", now).map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("counts a sleep that is still running up to now", () => {
    const running = sleep("s3", local("2026-11-17", 11, 0), null);
    expect(summarizeDay([running], [], [], "2026-11-17", now).sleepMinutes).toBe(60);
  });

  it("leaves today and empty days out of the Trends averages", () => {
    const feeds: Feed[] = [];
    const diapers: Diaper[] = [];
    const stats = dailyStats([overnight, nap], feeds, diapers, "2026-11-17", 7, now, dayKey(now));
    expect(stats).toHaveLength(7);
    expect(stats.at(-1)!.partial).toBe(true);
    const avg = averages(stats);
    expect(avg.fullDays).toBe(1); // only Monday has data and is complete
    expect(avg.sleepHours).toBe(2.5);
  });
});

describe("nursing timer", () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  it("keeps a separate time for each side, pauses, and totals them", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const feed = await startNursing(child.id, "left", null);
    const t0 = new Date(feed.startTime).getTime();
    const at = (seconds: number) => new Date(t0 + seconds * 1000);

    // Left runs for 6 minutes.
    expect(nursingSeconds(feed, at(360))).toEqual({ left: 360, right: 0, total: 360 });

    // Simulate the switch to the right at 6:00 and a pause at 8:40 by writing the same fields the taps write.
    await db.feeds.update(feed.id, { leftSeconds: 360, activeSide: "right", activeSince: at(360).toISOString() });
    let current = (await db.feeds.get(feed.id))!;
    expect(nursingSeconds(current, at(520))).toEqual({ left: 360, right: 160, total: 520 });

    await db.feeds.update(feed.id, { rightSeconds: 160, activeSide: null, activeSince: null });
    current = (await db.feeds.get(feed.id))!;
    // Paused: time passing adds nothing.
    expect(nursingSeconds(current, at(900)).total).toBe(520);

    await finishNursing(feed.id, at(900).toISOString());
    current = (await db.feeds.get(feed.id))!;
    expect(current.endTime).toBe(at(900).toISOString());
    expect(current.firstSide).toBe("left");
    expect(feedDurationSeconds(current)).toBe(520);
  });

  it("tapping the running side pauses, tapping the other side switches", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const feed = await startNursing(child.id, "right", null);
    await tapNursingSide(feed.id, "left");
    expect((await db.feeds.get(feed.id))!.activeSide).toBe("left");
    await tapNursingSide(feed.id, "left");
    const paused = (await db.feeds.get(feed.id))!;
    expect(paused.activeSide).toBeNull();
    expect(paused.endTime).toBeNull();
  });

  it("undoes ending a timer by putting it back exactly as it was", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const feed = await startNursing(child.id, "left", null);
    const t0 = new Date(feed.startTime).getTime();
    const at = (min: number) => new Date(t0 + min * 60000);
    await db.feeds.update(feed.id, { leftSeconds: 240, activeSide: "right", activeSince: at(4).toISOString() });
    const before = (await db.feeds.get(feed.id))!;
    await finishNursing(feed.id, at(6).toISOString());
    expect((await db.feeds.get(feed.id))!.endTime).toBe(at(6).toISOString());
    await resumeNursing(feed.id, before);
    const back = (await db.feeds.get(feed.id))!;
    expect([back.endTime, back.activeSide, back.leftSeconds, back.rightSeconds]).toEqual([null, "right", 240, 0]);
    // The right side kept counting through the time the timer was stopped.
    expect(nursingSeconds(back, at(7)).right).toBe(180);
    expect(back.dirty).toBe(1);
  });

  it("moves the start of a running timer and puts the difference on the starting side", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const feed = await startNursing(child.id, "left", null);
    const t0 = new Date(feed.startTime).getTime();
    const at = (min: number) => new Date(t0 + min * 60000);
    // Left ran for 2 minutes, then right took over; 3 minutes later the start is moved 6 minutes earlier.
    await db.feeds.update(feed.id, { leftSeconds: 120, activeSide: "right", activeSince: at(2).toISOString() });
    await setNursingStart(feed.id, at(-6).toISOString(), at(5));
    const earlier = (await db.feeds.get(feed.id))!;
    expect(earlier.startTime).toBe(at(-6).toISOString());
    expect(earlier.activeSide).toBe("right");
    const counted = nursingSeconds(earlier, at(5));
    expect([counted.left, counted.right]).toEqual([480, 180]);
    // The right side keeps counting from where it was.
    expect(nursingSeconds(earlier, at(6)).right).toBe(240);
    // Moving the start later takes time off the starting side, never below zero.
    await setNursingStart(feed.id, at(4).toISOString(), at(6));
    const later = nursingSeconds((await db.feeds.get(feed.id))!, at(6));
    expect([later.left, later.right]).toEqual([0, 240]);
  });

  it("adds a past feed with the time on each side and the side it started on", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const feed = await addPastNursing(child.id, null, "2026-11-17T07:41:00.000Z", 10, 5, "right");
    expect(feed.endTime).toBe("2026-11-17T07:56:00.000Z");
    expect([feed.leftSeconds, feed.rightSeconds, feed.firstSide]).toEqual([600, 300, "right"]);
    expect(feedDurationSeconds(feed)).toBe(900);
    // A feed with a break in it: 16 minutes of nursing inside a 22-minute session.
    const paused = await addPastNursing(child.id, null, "2026-11-17T10:00:00.000Z", 9, 7, "left", "2026-11-17T10:22:00.000Z");
    expect(paused.endTime).toBe("2026-11-17T10:22:00.000Z");
    expect(feedDurationSeconds(paused)).toBe(960);
    // With one side only, the starting side is that side.
    const oneSide = await addPastNursing(child.id, null, "2026-11-17T09:00:00.000Z", 0, 12);
    expect(oneSide.firstSide).toBe("right");
  });
});
