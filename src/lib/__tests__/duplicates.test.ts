import { beforeEach, describe, expect, it, vi } from "vitest";

const { cloud } = vi.hoisted(() => ({ cloud: { current: null as any } }));
vi.mock("../supabaseClient", async () => {
  const { FakeCloud } = await import("./fakeCloud");
  cloud.current = new FakeCloud();
  return { supabase: cloud.current.client(), syncConfigured: true };
});

import { db, createChild, addPastSleepSession, logDiaper, addPastNursing, listSessionsForChild } from "../db";
import { importHuckleberryCsv } from "../huckleberryImport";
import { fullSync } from "../sync";
import type { FakeCloud } from "./fakeCloud";

const FAMILY = "11111111-1111-1111-1111-111111111111";
const CSV = `"Type","Start","End","Duration","Start Condition","Start Location","End Condition","Notes","Logged By"
"Sleep","2026-12-02 08:45","2026-12-02 09:18","00:33",,,,,
"Sleep","2026-12-02 06:16","2026-12-02 07:00","00:44",,,,,
"Feed","2026-12-02 08:18","2026-12-02 08:33","00:14","00:14R","Breast",,,
"Diaper","2026-11-29 06:40",,,,,"Poo",,
"Pump","2026-11-29 08:31","2026-11-29 08:47","00:16","1oz",,,,
`;

/** A second device: same family and child in the cloud, but its own empty local storage. */
async function switchToAnotherDevice() {
  await db.delete();
  await db.open();
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("sleep-tracker:sync-cursor")) localStorage.removeItem(key);
  }
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  localStorage.clear();
  localStorage.setItem("sleep-tracker:family-id", FAMILY);
  (cloud.current as FakeCloud).reset();
});

describe("importing the same Huckleberry file on two devices", () => {
  it("does not leave two copies of each entry once the devices sync", async () => {
    const child = await createChild("Max", "2026-11-10");
    const options = { childId: child.id, timeZone: "UTC", importPumps: true };

    // Device 1 imports and syncs.
    await importHuckleberryCsv(CSV, options);
    await fullSync();

    // Device 2 imports the same file before it has pulled anything, then syncs.
    await switchToAnotherDevice();
    await db.children.put({ ...child, dirty: 0 });
    await importHuckleberryCsv(CSV, options);
    await fullSync();

    expect(await listSessionsForChild(child.id)).toHaveLength(2);
    expect((await db.feeds.toArray()).filter((f) => !f.deletedAt)).toHaveLength(1);
    expect((await db.diapers.toArray()).filter((d) => !d.deletedAt)).toHaveLength(1);
    expect((await db.containers.toArray()).filter((c) => !c.deletedAt)).toHaveLength(1);
    expect((cloud.current as FakeCloud).tables.sleep_sessions).toHaveLength(2);
  });

  it("does not bring back an imported entry that was deleted afterwards", async () => {
    const child = await createChild("Max", "2026-11-10");
    await importHuckleberryCsv(CSV, { childId: child.id, timeZone: "UTC" });
    const [first] = await listSessionsForChild(child.id);
    await db.sessions.update(first.id, { deletedAt: "2026-12-03T00:00:00.000Z" });

    const again = await importHuckleberryCsv(CSV, { childId: child.id, timeZone: "UTC" });
    expect(again.sleepsImported).toBe(0);
    expect(await listSessionsForChild(child.id)).toHaveLength(1);
  });
});

describe("cleaning up exact duplicates that already exist", () => {
  it("keeps one of each identical entry and removes the rest", async () => {
    const { removeExactDuplicates } = await import("../db");
    const child = await createChild("Max", "2026-11-10");
    // Two copies of the same sleep, nursing session and diaper, as left by two separate imports.
    const a = await addPastSleepSession(child.id, null, "2026-12-02T08:45:00.000Z", "2026-12-02T09:18:00.000Z");
    await db.sessions.update(a.id, { createdAt: "2026-12-02T20:00:00.000Z" });
    const b = await addPastSleepSession(child.id, null, "2026-12-02T08:45:00.000Z", "2026-12-02T09:18:00.000Z");
    await db.sessions.update(b.id, { createdAt: "2026-12-02T21:00:00.000Z", dirty: 0 });
    await addPastNursing(child.id, null, "2026-12-02T08:18:00.000Z", 0, 14);
    await addPastNursing(child.id, null, "2026-12-02T08:18:00.000Z", 0, 14);
    await logDiaper(child.id, "dirty", null, "2026-11-29T06:40:00.000Z");
    await logDiaper(child.id, "dirty", null, "2026-11-29T06:40:00.000Z");
    // Not duplicates: same start but a different end; and a wet diaper in the same minute as the dirty one.
    await addPastSleepSession(child.id, null, "2026-12-02T08:45:00.000Z", "2026-12-02T09:30:00.000Z");
    await logDiaper(child.id, "wet", null, "2026-11-29T06:40:00.000Z");

    expect(await removeExactDuplicates()).toBe(3);

    const sleeps = await listSessionsForChild(child.id);
    expect(sleeps).toHaveLength(2);
    expect(sleeps.map((s) => s.id)).toContain(a.id); // the copy created first is the one kept
    const removed = (await db.sessions.get(b.id))!;
    expect(removed.deletedAt).toBeTruthy();
    expect(removed.dirty).toBe(1); // queued so the other devices drop it too
    expect((await db.feeds.toArray()).filter((f) => !f.deletedAt)).toHaveLength(1);
    expect((await db.diapers.toArray()).filter((d) => !d.deletedAt)).toHaveLength(2);

    expect(await removeExactDuplicates()).toBe(0); // nothing left to do
  });
});
