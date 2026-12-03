import { db, newId, nowIso, updateChild, addFrozenBagWithId } from "./db";
import { dayKey } from "./days";
import type { SleepSession, Feed, Diaper, Side } from "./types";

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Converts a bare local wall-clock time in a given IANA timezone to a UTC Date, DST-aware. */
export function wallTimeToUtc(dateStr: string, timeStr: string, timeZone: string): Date {
  const naiveGuess = new Date(`${dateStr}T${timeStr}:00Z`);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  function readAsUtc(d: Date): Date {
    const parts = formatter.formatToParts(d);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    return new Date(Date.UTC(+map.year, +map.month - 1, +map.day, +map.hour, +map.minute, +map.second));
  }
  let guess = naiveGuess;
  for (let i = 0; i < 3; i++) {
    const delta = naiveGuess.getTime() - readAsUtc(guess).getTime();
    if (delta === 0) break;
    guess = new Date(guess.getTime() + delta);
  }
  return guess;
}

export interface HuckleberryImportOptions {
  childId: string;
  timeZone: string;
  /** Add each pumping row to the milk stash as a numbered bag in the freezer. */
  importPumps?: boolean;
}

export interface HuckleberryImportResult {
  totalRows: number;
  sleepsImported: number;
  feedsImported: number;
  diapersImported: number;
  /** Bag numbers given to imported pumps, oldest first, so they can be written on the bags. */
  pumpNumbers: number[];
  notesImported: number;
  /** Rows that match an entry already in the app (for example from an earlier run of the same file). */
  alreadyImported: number;
  /** Sleeps that overlap another sleep, in the file or already in the app. */
  overlapsSkipped: number;
  /** Rows with a missing or unreadable time, or a feed or diaper the importer could not make sense of. */
  unreadable: number;
  /** Kinds of row this app has no place for (pumping, growth, medicine, ...), with a count of each. */
  otherKinds: Record<string, number>;
}

const ML_PER_OZ = 29.5735;

/**
 * An id worked out from what the entry is (child, kind, times) rather than
 * picked at random. Importing the same file on two devices then produces
 * the same ids, so sync sees one entry, not two copies of it.
 */
async function stableId(...parts: string[]): Promise<string> {
  const data = new TextEncoder().encode(["huckleberry", ...parts].join("|"));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data)).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x80; // marked as a custom, name-based UUID (version 8)
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** "00:07R" -> { side: "right", seconds: 420 }. */
function parseSide(value: string): { side: Side; seconds: number } | null {
  const match = /(\d+):(\d+)\s*([LR])/i.exec(value);
  if (!match) return null;
  return {
    side: match[3].toUpperCase() === "L" ? "left" : "right",
    seconds: (Number(match[1]) * 60 + Number(match[2])) * 60,
  };
}

/** "4.7oz" or "120ml" -> ounces. */
function parseAmountOz(value: string): number | null {
  const match = /([\d.]+)\s*(oz|ml)/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const ounces = match[2].toLowerCase() === "ml" ? amount / ML_PER_OZ : amount;
  return Math.round(ounces * 100) / 100;
}

/**
 * One-time import of a Huckleberry CSV export: sleeps, feeds (nursing and
 * bottles) and diapers. Columns are matched by name, so extra columns in
 * newer exports are ignored. It is safe to run on the same file twice:
 * anything already in the app is skipped.
 *
 * Pumping rows are optional. The export doesn't say where the milk went, and
 * anything old enough to be in an export is past its fridge time, so an
 * imported pump becomes a bag in the freezer, dated from when it was pumped.
 */
export async function importHuckleberryCsv(
  csvText: string,
  options: HuckleberryImportOptions,
): Promise<HuckleberryImportResult> {
  const rows = parseCsv(csvText);
  const header = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const col = (name: string) => header.indexOf(name);
  const typeIdx = col("type");
  const startIdx = col("start");
  const endIdx = col("end");
  const startConditionIdx = col("start condition");
  const startLocationIdx = col("start location");
  const endConditionIdx = col("end condition");
  const notesIdx = col("notes");
  if (typeIdx < 0 || startIdx < 0) {
    throw new Error("This doesn't look like a Huckleberry export: it has no Type and Start columns.");
  }

  const child = await db.children.get(options.childId);
  if (!child) throw new Error("Child not found");

  const result: HuckleberryImportResult = {
    totalRows: Math.max(0, rows.length - 1),
    sleepsImported: 0,
    feedsImported: 0,
    diapersImported: 0,
    pumpNumbers: [],
    notesImported: 0,
    alreadyImported: 0,
    overlapsSkipped: 0,
    unreadable: 0,
    otherKinds: {},
  };

  const cell = (row: string[], index: number) => (index >= 0 ? (row[index] ?? "").trim() : "");
  const toDate = (raw: string): Date | null => {
    const [date, time] = raw.split(" ");
    if (!date || !time || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,2}:\d{2}/.test(time)) return null;
    const d = wallTimeToUtc(date, time.slice(0, 5).padStart(5, "0"), options.timeZone);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  // Compared to the minute, which is all the export records.
  const minute = (iso: string) => iso.slice(0, 16);

  // What is already in the app for this child, so nothing is added twice.
  const [existingSessions, existingFeeds, existingDiapers] = await Promise.all([
    db.sessions.where("childId").equals(options.childId).toArray(),
    db.feeds.where("childId").equals(options.childId).toArray(),
    db.diapers.where("childId").equals(options.childId).toArray(),
  ]);
  const liveSessions = existingSessions.filter((s) => !s.deletedAt);
  const sleepKeys = new Set(liveSessions.map((s) => `${minute(s.startTime)}|${s.endTime ? minute(s.endTime) : ""}`));
  const feedKeys = new Set(existingFeeds.filter((f) => !f.deletedAt).map((f) => `${f.kind}|${minute(f.startTime)}`));
  const diaperKeys = new Set(existingDiapers.filter((d) => !d.deletedAt).map((d) => `${d.kind}|${minute(d.time)}`));

  const existingBags = await db.containers.toArray();
  const pumpKeys = new Set(existingBags.filter((c) => !c.deletedAt).map((c) => minute(c.pumpedAt)));
  // Every id already on this device, including entries deleted since: an import never brings those back.
  const knownIds = new Set<string>(
    [...existingSessions, ...existingFeeds, ...existingDiapers, ...existingBags].map((row) => row.id),
  );
  const pumps: { id: string; at: Date; ounces: number }[] = [];
  const sleeps: { id: string; start: Date; end: Date; notes: string }[] = [];
  const feeds: Feed[] = [];
  const diapers: Diaper[] = [];
  const stamp = () => {
    const now = nowIso();
    return { createdAt: now, updatedAt: now, dirty: 1 as const };
  };

  for (const row of rows.slice(1)) {
    if (row.length <= 1) continue;
    const type = cell(row, typeIdx);
    const kind = type.toLowerCase();
    const start = toDate(cell(row, startIdx));
    const end = toDate(cell(row, endIdx));
    const startCondition = cell(row, startConditionIdx);
    const startLocation = cell(row, startLocationIdx).toLowerCase();
    const endCondition = cell(row, endConditionIdx);
    const notes = cell(row, notesIdx);

    if (kind === "sleep") {
      if (!start || !end || end <= start) {
        result.unreadable++;
        continue;
      }
      const key = `${minute(start.toISOString())}|${minute(end.toISOString())}`;
      const id = await stableId(options.childId, "sleep", key);
      if (sleepKeys.has(key) || knownIds.has(id)) {
        result.alreadyImported++;
        continue;
      }
      sleepKeys.add(key);
      sleeps.push({ id, start, end, notes });
    } else if (kind === "feed") {
      if (!start) {
        result.unreadable++;
        continue;
      }
      const base = {
        id: newId(),
        childId: options.childId,
        startTime: start.toISOString(),
        activeSide: null,
        activeSince: null,
        note: notes || null,
        loggedBy: null,
        deletedAt: null,
      };
      let feed: Feed | null = null;
      const amount = parseAmountOz(endCondition) ?? parseAmountOz(startCondition);
      const first = parseSide(startCondition);
      const second = parseSide(endCondition);
      if (startLocation === "bottle" || (amount !== null && !first && !second)) {
        if (amount === null) {
          result.unreadable++;
          continue;
        }
        const contents = startCondition.toLowerCase();
        const mixed = contents.includes("mixed");
        feed = {
          ...base,
          kind: "bottle",
          endTime: start.toISOString(),
          leftSeconds: 0,
          rightSeconds: 0,
          firstSide: null,
          // Milk from a bottle that isn't formula is recorded as pumped milk with no bag attached.
          milkType: contents.includes("formula") || mixed ? "formula" : "pumped",
          amountOz: amount,
          containerId: null,
          note: mixed ? ["Mixed breast milk and formula", notes].filter(Boolean).join(". ") : base.note,
          ...stamp(),
        };
      } else {
        // Huckleberry always writes the right side in one column and the left in the other, whichever
        // came first, so the starting side is only known when a single side was used. A side logged
        // as 00:00 was not used.
        const sides = [first, second].filter((s) => s !== null && s.seconds > 0) as { side: Side; seconds: number }[];
        const left = sides.filter((s) => s.side === "left").reduce((sum, s) => sum + s.seconds, 0);
        const right = sides.filter((s) => s.side === "right").reduce((sum, s) => sum + s.seconds, 0);
        const sidesTotal = left + right;
        const endTime = end && end > start ? end : sidesTotal > 0 ? new Date(start.getTime() + sidesTotal * 1000) : null;
        if (!endTime) {
          result.unreadable++;
          continue;
        }
        feed = {
          ...base,
          kind: "nursing",
          endTime: endTime.toISOString(),
          leftSeconds: left,
          rightSeconds: right,
          firstSide: sides.length === 1 ? sides[0].side : null,
          milkType: null,
          amountOz: null,
          containerId: null,
          ...stamp(),
        };
      }
      const key = `${feed.kind}|${minute(feed.startTime)}`;
      feed.id = await stableId(options.childId, "feed", key);
      if (feedKeys.has(key) || knownIds.has(feed.id)) {
        result.alreadyImported++;
        continue;
      }
      feedKeys.add(key);
      feeds.push(feed);
    } else if (kind === "diaper") {
      if (!start) {
        result.unreadable++;
        continue;
      }
      // "Pee", "Poo" or "Both", sometimes with a size or colour attached. A diaper that is both counts as dirty.
      const what = `${startCondition} ${endCondition}`.toLowerCase();
      const dirty = /poo|both|dirty|bm\b/.test(what);
      const wet = /pee|wet/.test(what);
      if (!dirty && !wet) {
        // A dry diaper, or one logged with no detail: nothing to record.
        result.unreadable++;
        continue;
      }
      const diaper: Diaper = {
        id: newId(),
        childId: options.childId,
        time: start.toISOString(),
        kind: dirty ? "dirty" : "wet",
        note: notes || null,
        loggedBy: null,
        deletedAt: null,
        ...stamp(),
      };
      const key = `${diaper.kind}|${minute(diaper.time)}`;
      diaper.id = await stableId(options.childId, "diaper", key);
      if (diaperKeys.has(key) || knownIds.has(diaper.id)) {
        result.alreadyImported++;
        continue;
      }
      diaperKeys.add(key);
      diapers.push(diaper);
    } else if (kind === "pump" && options.importPumps) {
      // One amount, or one per side: either way it went into the stash as a single bag.
      const ounces = (parseAmountOz(startCondition) ?? 0) + (parseAmountOz(endCondition) ?? 0);
      const at = end && start && end > start ? end : start;
      if (!at || ounces <= 0) {
        result.unreadable++;
        continue;
      }
      const key = minute(at.toISOString());
      const id = await stableId("pump", key); // milk is family-wide, so no child in the id
      if (pumpKeys.has(key) || knownIds.has(id)) {
        result.alreadyImported++;
        continue;
      }
      pumpKeys.add(key);
      pumps.push({ id, at, ounces: Math.round(ounces * 100) / 100 });
    } else {
      const label = type || "Blank";
      result.otherKinds[label] = (result.otherKinds[label] ?? 0) + 1;
    }
  }

  // Sleeps can't overlap each other, in the file or with what is already logged.
  sleeps.sort((a, b) => a.start.getTime() - b.start.getTime());
  const taken = liveSessions
    .filter((s) => s.endTime)
    .map((s) => ({ start: new Date(s.startTime).getTime(), end: new Date(s.endTime!).getTime() }));
  const acceptedSleeps: typeof sleeps = [];
  for (const sleep of sleeps) {
    const a = sleep.start.getTime();
    const b = sleep.end.getTime();
    if (taken.some((t) => a < t.end && b > t.start)) {
      result.overlapsSkipped++;
      continue;
    }
    taken.push({ start: a, end: b });
    acceptedSleeps.push(sleep);
  }

  for (const sleep of acceptedSleeps) {
    const session: SleepSession = {
      id: sleep.id,
      childId: options.childId,
      startTime: sleep.start.toISOString(),
      endTime: sleep.end.toISOString(),
      excluded: false,
      loggedBy: null,
      deletedAt: null,
      ...stamp(),
    };
    await db.sessions.put(session);
    result.sleepsImported++;

    if (sleep.notes) {
      const dateKey = dayKey(sleep.start);
      const existing = await db.notes.where("[childId+date]").equals([options.childId, dateKey]).first();
      if (existing) {
        await db.notes.update(existing.id, {
          text: existing.text ? `${existing.text}\n${sleep.notes}` : sleep.notes,
          updatedAt: nowIso(),
          dirty: 1,
        });
      } else {
        const noteId = await stableId(options.childId, "note", dateKey);
        await db.notes.put({ id: noteId, childId: options.childId, date: dateKey, text: sleep.notes, author: null, ...stamp() });
        result.notesImported++;
      }
    }
  }

  await db.feeds.bulkPut(feeds);
  result.feedsImported = feeds.length;
  await db.diapers.bulkPut(diapers);
  result.diapersImported = diapers.length;

  pumps.sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const pump of pumps) {
    const bag = await addFrozenBagWithId(pump.id, pump.ounces, pump.at.toISOString());
    result.pumpNumbers.push(bag.number);
  }

  // Make sure what was just imported is visible for this child.
  const show: { trackFeeds?: boolean; trackDiapers?: boolean } = {};
  if (feeds.length > 0 && !child.trackFeeds) show.trackFeeds = true;
  if (diapers.length > 0 && !child.trackDiapers) show.trackDiapers = true;
  if (Object.keys(show).length > 0) await updateChild(child.id, show);

  return result;
}
