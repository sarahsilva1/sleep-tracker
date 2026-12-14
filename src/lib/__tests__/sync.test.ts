import { beforeEach, describe, expect, it, vi } from "vitest";

const { cloud } = vi.hoisted(() => {
  // Hoisted so the mocked client exists before sync.ts is imported.
  return { cloud: { current: null as any } };
});

vi.mock("../supabaseClient", async () => {
  const { FakeCloud } = await import("./fakeCloud");
  cloud.current = new FakeCloud();
  return { supabase: cloud.current.client(), syncConfigured: true };
});

import { db, startSleepSession, endSleepSession, createChild, removeCaregiver, createCaregiver, logDiaper, updateChild } from "../db";
import { fullSync } from "../sync";
import { syncState } from "../syncState.svelte";
import type { FakeCloud } from "./fakeCloud";

const FAMILY = "11111111-1111-1111-1111-111111111111";
const fake = () => cloud.current as FakeCloud;

function remoteSession(id: string, childId: string, updatedAt: string, endTime: string | null) {
  return {
    id,
    family_id: FAMILY,
    child_id: childId,
    start_time: "2026-11-30T08:00:00.000Z",
    end_time: endTime,
    excluded: false,
    logged_by: null,
    created_at: "2026-11-30T08:00:00.000Z",
    updated_at: updatedAt,
    deleted_at: null,
  };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  localStorage.clear();
  localStorage.setItem("sleep-tracker:family-id", FAMILY);
  fake().reset();
  syncState.needsDbUpdate = false;
});

describe("sync", () => {
  it("never lets a phone with an old copy overwrite a newer edit in the cloud", async () => {
    const child = await createChild("Baby", "2026-10-20");
    // This phone still thinks the sleep is running (its copy is from 08:00)...
    await db.sessions.put({
      id: "aaaaaaaa-0000-0000-0000-000000000001",
      childId: child.id,
      startTime: "2026-11-30T08:00:00.000Z",
      endTime: null,
      excluded: false,
      loggedBy: null,
      createdAt: "2026-11-30T08:00:00.000Z",
      updatedAt: "2026-11-30T08:00:00.000Z",
      deletedAt: null,
      dirty: 1,
    });
    // ...but the other phone logged the wake-up at 09:30.
    fake().put("sleep_sessions", remoteSession("aaaaaaaa-0000-0000-0000-000000000001", child.id, "2026-11-30T09:30:00.000Z", "2026-11-30T09:30:00.000Z"));

    await fullSync();

    const local = await db.sessions.get("aaaaaaaa-0000-0000-0000-000000000001");
    expect(local?.endTime).toBe("2026-11-30T09:30:00.000Z");
    expect(local?.dirty).toBe(0);
    const remote = fake().tables.sleep_sessions[0];
    expect(Date.parse(remote.end_time)).toBe(Date.parse("2026-11-30T09:30:00.000Z"));
  });

  it("sends local edits that are newer than the cloud copy, then stops resending them", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const session = await startSleepSession(child.id, null, "2026-11-30T08:00:00.000Z");
    await fullSync();
    expect(fake().tables.sleep_sessions).toHaveLength(1);
    expect(fake().tables.sleep_sessions[0].end_time).toBeNull();

    await endSleepSession(session.id, "2026-11-30T09:00:00.000Z");
    await fullSync();
    expect(Date.parse(fake().tables.sleep_sessions[0].end_time)).toBe(Date.parse("2026-11-30T09:00:00.000Z"));
    expect((await db.sessions.get(session.id))?.dirty).toBe(0);

    fake().upserts = [];
    await fullSync();
    expect(fake().upserts).toEqual([]); // nothing changed, nothing sent
  });

  it("merges entries logged on each phone", async () => {
    const child = await createChild("Baby", "2026-10-20");
    await fullSync();
    await logDiaper(child.id, "wet", null, "2026-11-30T10:00:00.000Z");
    fake().put("sleep_sessions", remoteSession("bbbbbbbb-0000-0000-0000-000000000002", child.id, "2026-11-30T11:00:00.000Z", "2026-11-30T11:00:00.000Z"));

    await fullSync();

    expect(await db.sessions.count()).toBe(1);
    expect(fake().tables.diapers).toHaveLength(1);
    expect(fake().tables.diapers[0].kind).toBe("wet");
  });

  it("only asks the cloud for what changed since the last sync", async () => {
    const child = await createChild("Baby", "2026-10-20");
    for (let i = 0; i < 5; i++) {
      fake().put("sleep_sessions", remoteSession(`cccccccc-0000-0000-0000-00000000000${i}`, child.id, "2026-11-30T11:00:00.000Z", "2026-11-30T11:00:00.000Z"));
    }
    await fullSync();
    expect(await db.sessions.count()).toBe(5);

    // A later edit from the other phone arrives on the next sync even though
    // its device timestamp is older than rows already seen.
    fake().put("sleep_sessions", remoteSession("dddddddd-0000-0000-0000-000000000009", child.id, "2026-11-29T07:00:00.000Z", "2026-11-29T07:00:00.000Z"));
    await fullSync();
    expect(await db.sessions.count()).toBe(6);
  });

  it("reads more than 1000 rows by paging", async () => {
    const child = await createChild("Baby", "2026-10-20");
    for (let i = 0; i < 2300; i++) {
      const id = `eeeeeeee-0000-0000-0000-${String(i).padStart(12, "0")}`;
      fake().put("sleep_sessions", remoteSession(id, child.id, "2026-11-30T11:00:00.000Z", "2026-11-30T11:00:00.000Z"));
    }
    await fullSync();
    expect(await db.sessions.count()).toBe(2300);
  });

  it("keeps syncing sleep against a database that has not been updated yet", async () => {
    const f = fake();
    for (const table of ["feeds", "diapers", "milk_containers", "family_settings"]) f.missingTables.add(table);
    for (const table of ["caregivers", "children", "sleep_sessions", "day_notes"]) {
      f.missingColumns[table] = new Set(["server_updated_at"]);
    }
    f.missingColumns.children.add("predictions_enabled").add("track_feeds").add("track_diapers");
    f.missingColumns.caregivers.add("deleted_at");

    const child = await createChild("Baby", "2026-10-20");
    await startSleepSession(child.id, null, "2026-11-30T08:00:00.000Z");
    await logDiaper(child.id, "dirty", null);
    f.put("sleep_sessions", remoteSession("ffffffff-0000-0000-0000-000000000001", child.id, "2026-11-30T11:00:00.000Z", "2026-11-30T11:00:00.000Z"));

    await fullSync();

    expect(syncState.needsDbUpdate).toBe(true);
    expect(f.tables.children).toHaveLength(1);
    expect(f.tables.children[0].predictions_enabled).toBeUndefined();
    expect(f.tables.sleep_sessions).toHaveLength(2);
    expect(await db.sessions.count()).toBe(2);
    // The diaper waits on this phone until the database is updated...
    expect((await db.diapers.toArray())[0].dirty).toBe(1);

    // ...and goes up as soon as it is.
    f.missingTables.clear();
    f.missingColumns = {};
    await fullSync();
    expect(syncState.needsDbUpdate).toBe(false);
    expect(f.tables.diapers).toHaveLength(1);
    expect(f.tables.children[0].predictions_enabled).toBe(false);
  });

  it("syncs a child's wake window settings, and keeps them on this device until the database has the columns", async () => {
    const f = fake();
    f.missingColumns.children = new Set(["wake_window_reminder", "wake_window_min", "wake_window_max"]);
    const child = await createChild("Baby", "2026-10-20");
    await updateChild(child.id, { wakeWindowReminder: false, wakeWindowMin: 50, wakeWindowMax: 75 });
    // Dated in the past, so the edits below can each be newer than the one before.
    await db.children.update(child.id, { updatedAt: "2026-12-01T00:00:00.000Z" });

    await fullSync();
    expect(syncState.needsDbUpdate).toBe(true);
    expect(f.tables.children[0].wake_window_min).toBeUndefined();

    // Another device renames the child; the cloud copy is newer but knows nothing of wake windows.
    f.put("children", { ...f.tables.children[0], name: "Maxine", updated_at: "2026-12-02T00:00:00.000Z" });
    await fullSync();
    const kept = (await db.children.get(child.id))!;
    expect(kept.name).toBe("Maxine");
    expect([kept.wakeWindowReminder, kept.wakeWindowMin, kept.wakeWindowMax]).toEqual([false, 50, 75]);

    // Once the database is updated, an edit here goes up with the settings...
    f.missingColumns = {};
    await updateChild(child.id, { wakeWindowMax: 80 });
    await fullSync();
    expect(syncState.needsDbUpdate).toBe(false);
    expect(f.tables.children[0]).toMatchObject({ wake_window_reminder: false, wake_window_min: 50, wake_window_max: 80 });

    // ...and a change made on another device comes down.
    f.put("children", { ...f.tables.children[0], wake_window_reminder: true, wake_window_min: null, wake_window_max: null, updated_at: new Date(Date.now() + 120_000).toISOString() });
    await fullSync();
    const pulled = (await db.children.get(child.id))!;
    expect([pulled.wakeWindowReminder, pulled.wakeWindowMin, pulled.wakeWindowMax]).toEqual([true, null, null]);
  });

  it("keeps a removed caregiver removed", async () => {
    const sam = await createCaregiver("Sam");
    await fullSync();
    await removeCaregiver(sam.id);
    await fullSync();
    expect(fake().tables.caregivers[0].deleted_at).toBeTruthy();
    await fullSync();
    expect((await db.caregivers.get(sam.id))?.deletedAt).toBeTruthy();
  });
});
