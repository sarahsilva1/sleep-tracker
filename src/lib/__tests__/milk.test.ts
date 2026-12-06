import { beforeEach, describe, expect, it } from "vitest";
import {
  db,
  addPump,
  addBottle,
  createChild,
  setFeedDeleted,
  updateFeed,
  freezeContainer,
  setContainerDiscarded,
  setPumpDeleted,
  updateContainer,
} from "../db";
import { bagLabel, canFreeze, expiryOf, isExpired, lastDayBags, milkNeedsAttention, storedBags } from "../milk";

const windows = { fridgeDays: 4, freezerMonths: 4, openedHours: 2 };
const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe("milk bags", () => {
  it("numbers bags 1, 2, 3 and never reuses a number, even after an undo", async () => {
    const first = await addPump(8, 2, "fridge", null, "2026-11-14T15:00:00.000Z");
    expect(first.map((b) => b.number)).toEqual([1, 2]);
    expect(first.map((b) => b.originalOz)).toEqual([4, 4]);
    await setPumpDeleted(first[0].pumpId, true); // undo the pump
    const second = await addPump(4, 1, "fridge", null, "2026-11-15T15:00:00.000Z");
    expect(second[0].number).toBe(3);
  });

  it("expires fridge milk after 4 days", async () => {
    const [bag] = await addPump(4, 1, "fridge", null, "2026-11-14T15:00:00.000Z");
    expect(expiryOf(bag, windows).toISOString()).toBe("2026-11-18T15:00:00.000Z");
    expect(isExpired(bag, windows, at("2026-11-18T14:59:00.000Z"))).toBe(false);
    expect(isExpired(bag, windows, at("2026-11-18T15:00:00.000Z"))).toBe(true);
    expect(bagLabel(bag, windows, at("2026-11-19T09:00:00.000Z"))).toEqual({ text: "Expired", tone: "exp" });
  });

  it("gives frozen milk 4 months from the day it was frozen, and only freezes unopened milk inside its fridge window", async () => {
    const [bag] = await addPump(4, 1, "fridge", null, "2026-11-14T15:00:00.000Z");
    expect(canFreeze(bag, windows, at("2026-11-17T12:00:00.000Z"))).toBe(true);
    expect(canFreeze(bag, windows, at("2026-11-19T12:00:00.000Z"))).toBe(false); // already expired

    await freezeContainer(bag.id, "2026-11-17T12:00:00.000Z");
    const frozen = (await db.containers.get(bag.id))!;
    expect(frozen.location).toBe("freezer");
    expect(expiryOf(frozen, windows).toISOString()).toBe("2027-03-17T12:00:00.000Z");
    expect(canFreeze(frozen, windows, at("2026-11-18T12:00:00.000Z"))).toBe(false);
  });

  it("puts leftover milk back with a 2-hour window from the last feed, and stops it being frozen", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const [bag] = await addPump(4, 1, "fridge", null, "2026-11-14T15:00:00.000Z");
    await addBottle(child.id, null, "2026-11-17T08:05:00.000Z", "pumped", 3, bag.id);

    let after = (await db.containers.get(bag.id))!;
    expect(after.amountOz).toBe(1);
    expect(after.status).toBe("stored");
    expect(after.lastFedAt).toBe("2026-11-17T08:05:00.000Z");
    expect(expiryOf(after, windows).toISOString()).toBe("2026-11-17T10:05:00.000Z");
    expect(canFreeze(after, windows, at("2026-11-17T08:30:00.000Z"))).toBe(false);
    expect(bagLabel(after, windows, at("2026-11-17T08:15:00.000Z")).text).toBe("1h 50m left");

    // A second feed from the same bag restarts the 2 hours and finishes the bag.
    await addBottle(child.id, null, "2026-11-17T09:30:00.000Z", "pumped", 1, bag.id);
    after = (await db.containers.get(bag.id))!;
    expect(after.amountOz).toBe(0);
    expect(after.status).toBe("used");
    expect(storedBags([after], windows)).toEqual([]);
  });

  it("moves leftover from a frozen bag to the fridge", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const [bag] = await addPump(5, 1, "freezer", null, "2026-10-09T15:00:00.000Z");
    await addBottle(child.id, null, "2026-11-17T08:05:00.000Z", "pumped", 3, bag.id);
    const after = (await db.containers.get(bag.id))!;
    expect(after.location).toBe("fridge");
    expect(after.amountOz).toBe(2);
    expect(expiryOf(after, windows).toISOString()).toBe("2026-11-17T10:05:00.000Z");
  });

  it("returns the milk to its bag when a bottle is deleted or made smaller", async () => {
    const child = await createChild("Baby", "2026-10-20");
    const [bag] = await addPump(5, 1, "freezer", null, "2026-10-09T15:00:00.000Z");
    const bottle = await addBottle(child.id, null, "2026-11-17T08:05:00.000Z", "pumped", 3, bag.id);

    await updateFeed(bottle.id, { amountOz: 2 });
    expect((await db.containers.get(bag.id))!.amountOz).toBe(3);

    await setFeedDeleted(bottle.id, true);
    const restored = (await db.containers.get(bag.id))!;
    expect(restored.amountOz).toBe(5);
    expect(restored.lastFedAt).toBeNull();
    expect(restored.location).toBe("freezer"); // untouched again, so back where it was
  });

  it("corrects a bag's amount and pumped time, keeping what was already fed from it", async () => {
    const child = await createChild("Baby", "2026-10-20");
    // Logged as 1 oz in the freezer; it was really 2 oz.
    const [frozen] = await addPump(1, 1, "freezer", null, "2026-11-20T15:00:00.000Z");
    await updateContainer(frozen.id, { originalOz: 2 });
    const fixed = (await db.containers.get(frozen.id))!;
    expect([fixed.originalOz, fixed.amountOz, fixed.location, fixed.status]).toEqual([2, 2, "freezer", "stored"]);
    expect(fixed.dirty).toBe(1);

    // A bag already fed from: 4 oz logged, 3 oz fed, really 5 oz, so 2 oz is left.
    const [opened] = await addPump(4, 1, "fridge", null, "2026-11-17T06:00:00.000Z");
    await addBottle(child.id, null, "2026-11-17T08:00:00.000Z", "pumped", 3, opened.id);
    await updateContainer(opened.id, { originalOz: 5 });
    expect((await db.containers.get(opened.id))!.amountOz).toBe(2);

    // The fridge time follows a corrected pumped time.
    const [fresh] = await addPump(3, 1, "fridge", null, "2026-11-17T06:00:00.000Z");
    await updateContainer(fresh.id, { pumpedAt: "2026-11-16T06:00:00.000Z" });
    expect(expiryOf((await db.containers.get(fresh.id))!, windows).toISOString()).toBe("2026-11-20T06:00:00.000Z");
  });

  it("flags the Milk tab for a bag on its last fridge day or an expired bag, and not otherwise", async () => {
    const [bag] = await addPump(4, 1, "fridge", null, "2026-11-14T15:00:00.000Z");
    const bags = () => db.containers.toArray();
    expect(milkNeedsAttention(await bags(), windows, at("2026-11-15T09:00:00.000Z"))).toBe(false);
    expect(bagLabel(bag, windows, at("2026-11-17T09:00:00.000Z"))).toEqual({ text: "1 day left", tone: "warn" });
    expect(lastDayBags(await bags(), windows, at("2026-11-17T09:00:00.000Z")).map((b) => b.number)).toEqual([1]);
    expect(milkNeedsAttention(await bags(), windows, at("2026-11-17T09:00:00.000Z"))).toBe(true);
    expect(milkNeedsAttention(await bags(), windows, at("2026-11-19T09:00:00.000Z"))).toBe(true); // expired

    await setContainerDiscarded(bag.id, true);
    expect(milkNeedsAttention(await bags(), windows, at("2026-11-19T09:00:00.000Z"))).toBe(false);
  });

  it("follows the storage times set in Settings", async () => {
    const [bag] = await addPump(4, 1, "fridge", null, "2026-11-14T15:00:00.000Z");
    expect(expiryOf(bag, { ...windows, fridgeDays: 3 }).toISOString()).toBe("2026-11-17T15:00:00.000Z");
  });
});
