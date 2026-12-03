import { beforeEach, expect, it } from "vitest";
import {
  db,
  createCaregiver,
  updateCaregiver,
  listCaregivers,
  mergeDuplicateCaregivers,
  setDeviceCaregiverId,
  getDeviceCaregiverId,
} from "../db";

beforeEach(async () => {
  await db.delete();
  await db.open();
  localStorage.clear();
});

it("treats a name as taken whatever its capitals or spacing", async () => {
  const sarah = await createCaregiver("Sarah");
  const again = await createCaregiver("  sarah ");
  expect(again.id).toBe(sarah.id); // the existing caregiver, not a second one
  expect(await listCaregivers()).toHaveLength(1);

  const sam = await createCaregiver("Sam");
  await expect(updateCaregiver(sam.id, { firstName: "SARAH" })).rejects.toThrow("already a caregiver called Sarah");
  // Fixing the capitals of your own name is fine.
  await updateCaregiver(sam.id, { firstName: "sam" });
  expect((await db.caregivers.get(sam.id))?.firstName).toBe("sam");
});

it("folds together duplicates that arrive from another phone, keeping the earliest", async () => {
  const stamp = (at: string) => ({ avatar: null, deletedAt: null, createdAt: at, updatedAt: at, dirty: 0 as const });
  await db.caregivers.bulkPut([
    { id: "first", firstName: "Sarah", ...stamp("2026-09-01T10:00:00.000Z") },
    { id: "second", firstName: "sarah", ...stamp("2026-12-02T10:00:00.000Z") },
    { id: "sam", firstName: "Sam", ...stamp("2026-09-02T10:00:00.000Z") },
  ]);
  setDeviceCaregiverId("second"); // this phone was using the later duplicate

  expect(await mergeDuplicateCaregivers()).toBe(true);

  expect((await listCaregivers()).map((c) => c.id).sort()).toEqual(["first", "sam"]);
  const removed = (await db.caregivers.get("second"))!;
  expect(removed.deletedAt).toBeTruthy();
  expect(removed.dirty).toBe(1); // queued so the other phones see it removed too
  expect(getDeviceCaregiverId()).toBe("first");
  // Still on record, so entries it logged keep their name.
  expect(await listCaregivers(true)).toHaveLength(3);

  expect(await mergeDuplicateCaregivers()).toBe(false); // nothing left to do
});

it("follows its name to the kept caregiver when another phone did the merge", async () => {
  const stamp = (at: string) => ({ avatar: null, createdAt: at, updatedAt: at, dirty: 0 as const });
  await db.caregivers.bulkPut([
    { id: "first", firstName: "Sarah", deletedAt: null, ...stamp("2026-09-01T10:00:00.000Z") },
    { id: "second", firstName: "Sarah", deletedAt: "2026-12-02T12:00:00.000Z", ...stamp("2026-12-02T10:00:00.000Z") },
  ]);
  setDeviceCaregiverId("second");
  await mergeDuplicateCaregivers();
  expect(getDeviceCaregiverId()).toBe("first");
});
