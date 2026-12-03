import Dexie from "dexie";
import { expect, it } from "vitest";
import { db } from "../db";

it("keeps every existing entry when the app updates to the new local database version", async () => {
  await db.delete();

  // The database exactly as the previous version of the app left it.
  const old = new Dexie("sleep-tracker");
  old.version(2).stores({
    children: "id, updatedAt",
    caregivers: "id, updatedAt",
    sessions: "id, childId, startTime, updatedAt",
    notes: "id, [childId+date], updatedAt",
  });
  await old.open();
  const stamp = { createdAt: "2026-09-01T10:00:00.000Z", updatedAt: "2026-09-01T10:00:00.000Z" };
  await old.table("children").bulkPut([
    { id: "baby", name: "Baby", dateOfBirth: "2026-10-20", avatar: null, typicalBedtime: "19:30", typicalWakeTime: "07:00", typicalNapCount: 4, hidden: false, ...stamp },
    { id: "jack", name: "Jack", dateOfBirth: "2023-05-01", avatar: "J", typicalBedtime: "19:30", typicalWakeTime: "06:30", typicalNapCount: 1, hidden: false, ...stamp },
  ]);
  await old.table("caregivers").put({ id: "sarah", firstName: "Sarah", avatar: null, ...stamp });
  await old.table("sessions").bulkPut([
    { id: "s1", childId: "baby", startTime: "2026-11-16T12:00:00.000Z", endTime: "2026-11-16T13:00:00.000Z", excluded: false, loggedBy: "sarah", deletedAt: null, ...stamp },
    { id: "s2", childId: "jack", startTime: "2026-11-16T19:30:00.000Z", endTime: null, excluded: false, loggedBy: null, deletedAt: null, ...stamp },
  ]);
  await old.table("notes").put({ id: "n1", childId: "baby", date: "2026-11-16", text: "Fussy", author: "sarah", ...stamp });
  old.close();

  await db.open();

  expect(await db.sessions.count()).toBe(2);
  expect((await db.sessions.get("s1"))?.endTime).toBe("2026-11-16T13:00:00.000Z");
  expect((await db.sessions.get("s2"))?.endTime).toBeNull();
  expect((await db.notes.get("n1"))?.text).toBe("Fussy");
  expect((await db.caregivers.get("sarah"))?.deletedAt).toBeNull();

  const baby = await db.children.get("baby");
  expect(baby?.predictionsEnabled).toBe(true);
  expect(baby?.trackFeeds).toBe(true);
  expect(baby?.trackDiapers).toBe(true);

  // An older child starts with the feed and diaper cards hidden.
  const jack = await db.children.get("jack");
  expect(jack?.name).toBe("Jack");
  expect(jack?.trackFeeds).toBe(false);
  expect(jack?.trackDiapers).toBe(false);

  // New, empty tables exist alongside the old data.
  expect(await db.feeds.count()).toBe(0);
  expect(await db.diapers.count()).toBe(0);
  expect(await db.containers.count()).toBe(0);
});
