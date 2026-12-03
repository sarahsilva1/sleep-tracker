import { beforeEach, expect, it } from "vitest";
import { db, createChild, feedDurationSeconds } from "../db";
import { importHuckleberryCsv } from "../huckleberryImport";

// Rows in the shapes Huckleberry exports, including the newer "Logged By" column.
const CSV = `"Type","Start","End","Duration","Start Condition","Start Location","End Condition","Notes","Logged By"
"Sleep","2026-11-03 13:38","2026-11-03 14:14","00:36",,,,,
"Sleep","2026-11-02 19:32","2026-11-03 03:52","08:20",,,,"Slept well",
"Feed","2026-11-03 13:27",,,"Breast Milk","Bottle","1oz",,
"Feed","2026-11-03 12:20",,,"Formula","Bottle","120ml",,
"Feed","2026-11-01 16:20","2026-11-01 16:43","00:23","00:13R","Breast","00:10L","Sleepy",
"Feed","2026-11-01 10:05","2026-11-01 10:17","00:12",,"Breast","00:12L",,
"Feed","2026-10-31 05:00","2026-10-31 05:14","00:14","00:14R","Breast","00:00L",,
"Diaper","2026-11-03 15:12",,,,,"Pee",,
"Diaper","2026-11-02 17:55",,,,,"Poo",,
"Diaper","2026-11-02 09:10",,,,,"Both, pee:medium poo:large",,
"Diaper","2026-11-02 07:00",,,,,"Dry",,
"Pump","2026-11-03 13:13","2026-11-03 13:29","00:16","100ml",,,,
"Growth","2026-11-01 09:00",,,"8lb",,,,
`;

beforeEach(async () => {
  await db.delete();
  await db.open();
});

it("imports sleeps, nursing, bottles and diapers from a Huckleberry export", async () => {
  const child = await createChild("Baby", "2026-10-20");
  const result = await importHuckleberryCsv(CSV, { childId: child.id, timeZone: "UTC" });

  expect(result).toMatchObject({
    totalRows: 13,
    sleepsImported: 2,
    feedsImported: 5,
    diapersImported: 3,
    alreadyImported: 0,
    unreadable: 1, // the dry diaper
    otherKinds: { Pump: 1, Growth: 1 },
  });

  const feeds = (await db.feeds.toArray()).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const [rightOnly, leftOnly, bothSides, formula, pumped] = feeds;

  // A side logged as 00:00 was not used.
  expect(rightOnly).toMatchObject({ kind: "nursing", leftSeconds: 0, rightSeconds: 840, firstSide: "right" });

  expect(leftOnly).toMatchObject({ kind: "nursing", leftSeconds: 720, rightSeconds: 0, firstSide: "left" });
  expect(bothSides).toMatchObject({
    kind: "nursing",
    startTime: "2026-11-01T16:20:00.000Z",
    endTime: "2026-11-01T16:43:00.000Z",
    leftSeconds: 600,
    rightSeconds: 780,
    firstSide: null, // the export doesn't say which side came first
    note: "Sleepy",
  });
  expect(feedDurationSeconds(bothSides)).toBe(23 * 60);
  expect(formula).toMatchObject({ kind: "bottle", milkType: "formula", amountOz: 4.06 });
  expect(pumped).toMatchObject({ kind: "bottle", milkType: "pumped", amountOz: 1, containerId: null });

  const diapers = (await db.diapers.toArray()).sort((a, b) => a.time.localeCompare(b.time));
  expect(diapers.map((d) => d.kind)).toEqual(["dirty", "dirty", "wet"]); // "Both" counts as dirty

  // Pumps are left out unless asked for, and every new row is queued for sync.
  expect(await db.containers.count()).toBe(0);
  expect(feeds.every((f) => f.dirty === 1)).toBe(true);
});

it("adds pumped milk to the freezer as numbered bags when asked", async () => {
  const child = await createChild("Baby", "2026-10-20");
  const options = { childId: child.id, timeZone: "UTC", importPumps: true };
  const result = await importHuckleberryCsv(CSV, options);

  expect(result.pumpNumbers).toEqual([1]);
  expect(result.otherKinds).toEqual({ Growth: 1 });
  const [bag] = await db.containers.toArray();
  expect(bag).toMatchObject({
    number: 1,
    originalOz: 3.38, // 100 ml
    amountOz: 3.38,
    location: "freezer",
    status: "stored",
    pumpedAt: "2026-11-03T13:29:00.000Z", // when the pumping session ended
    frozenAt: "2026-11-03T13:29:00.000Z",
  });

  // Running the file again doesn't add a second bag.
  const again = await importHuckleberryCsv(CSV, options);
  expect(again.pumpNumbers).toEqual([]);
  expect(await db.containers.count()).toBe(1);
});

it("can be run again on the same file without adding anything twice", async () => {
  const child = await createChild("Baby", "2026-10-20");
  await importHuckleberryCsv(CSV, { childId: child.id, timeZone: "UTC" });
  const again = await importHuckleberryCsv(CSV, { childId: child.id, timeZone: "UTC" });

  expect(again).toMatchObject({ sleepsImported: 0, feedsImported: 0, diapersImported: 0, alreadyImported: 10 });
  expect(await db.sessions.count()).toBe(2);
  expect(await db.feeds.count()).toBe(5);
  expect(await db.diapers.count()).toBe(3);
});

it("turns on the feed and diaper cards for a child who had them hidden", async () => {
  const child = await createChild("Jack", "2023-05-01"); // older child: cards start hidden
  expect(child.trackFeeds).toBe(false);
  await importHuckleberryCsv(CSV, { childId: child.id, timeZone: "UTC" });
  const after = (await db.children.get(child.id))!;
  expect(after.trackFeeds).toBe(true);
  expect(after.trackDiapers).toBe(true);
});
