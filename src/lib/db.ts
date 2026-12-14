import Dexie, { type Table } from "dexie";
import {
  DEFAULT_FAMILY_SETTINGS,
  type Child,
  type Caregiver,
  type SleepSession,
  type DayNote,
  type Feed,
  type Diaper,
  type MilkContainer,
  type FamilySettings,
  type Side,
} from "./types";
import { ageInMonths } from "./prediction";

export function newId(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Fields every local edit sets: a fresh timestamp, and the "not yet pushed" flag. */
function stamp(): { updatedAt: string; dirty: 1 } {
  return { updatedAt: nowIso(), dirty: 1 };
}

function created(): { createdAt: string; updatedAt: string; dirty: 1 } {
  const now = nowIso();
  return { createdAt: now, updatedAt: now, dirty: 1 };
}

const DEFAULT_BEDTIME = "19:30";
const DEFAULT_WAKE_TIME = "06:30";

/** Children this old or older start with the feed and diaper cards hidden. */
const FEEDS_AND_DIAPERS_DEFAULT_MAX_AGE_MONTHS = 24;

function defaultNapCountForAge(ageMonths: number): number {
  if (ageMonths < 6) return 4;
  if (ageMonths < 9) return 3;
  if (ageMonths < 15) return 2;
  if (ageMonths < 36) return 1;
  return 0;
}

class SleepTrackerDB extends Dexie {
  children!: Table<Child, string>;
  caregivers!: Table<Caregiver, string>;
  sessions!: Table<SleepSession, string>;
  notes!: Table<DayNote, string>;
  feeds!: Table<Feed, string>;
  diapers!: Table<Diaper, string>;
  containers!: Table<MilkContainer, string>;
  settings!: Table<FamilySettings, string>;

  constructor() {
    super("sleep-tracker");

    this.version(1).stores({
      children: "id, updatedAt",
      sessions: "id, childId, startTime, updatedAt",
      notes: "id, [childId+date], updatedAt",
      overrides: "[childId+slot]",
    });

    // v2: caregivers, avatars/bedtime/wake/nap-count/hidden on children,
    // logged_by + soft delete on sessions, author on notes. The old
    // per-slot SweetSpot override table is dropped (cut per spec).
    this.version(2)
      .stores({
        children: "id, updatedAt",
        caregivers: "id, updatedAt",
        sessions: "id, childId, startTime, updatedAt",
        notes: "id, [childId+date], updatedAt",
        overrides: null,
      })
      .upgrade(async (tx) => {
        const now = nowIso();
        await tx
          .table("children")
          .toCollection()
          .modify((c: any) => {
            const ageMonths = ageInMonths(c.dateOfBirth, new Date());
            c.avatar = c.avatar ?? null;
            c.typicalBedtime = c.typicalBedtime ?? DEFAULT_BEDTIME;
            c.typicalWakeTime = c.typicalWakeTime ?? DEFAULT_WAKE_TIME;
            c.typicalNapCount = c.typicalNapCount ?? defaultNapCountForAge(ageMonths);
            c.hidden = c.hidden ?? false;
            delete c.deleted;
          });
        await tx
          .table("sessions")
          .toCollection()
          .modify((s: any) => {
            s.loggedBy = s.loggedBy ?? null;
            s.deletedAt = s.deleted ? now : null;
            delete s.deleted;
          });
        await tx
          .table("notes")
          .toCollection()
          .modify((n: any) => {
            n.author = n.author ?? null;
            delete n.deleted;
          });
      });

    // v3: feeds, diapers, milk bags and family settings. Every table gains a
    // `dirty` index so sync can push only what changed on this device. All
    // existing rows are kept; nothing is deleted or rewritten beyond adding
    // the new fields.
    this.version(3)
      .stores({
        children: "id, updatedAt, dirty",
        caregivers: "id, updatedAt, dirty",
        sessions: "id, childId, startTime, updatedAt, dirty",
        notes: "id, [childId+date], updatedAt, dirty",
        feeds: "id, childId, startTime, updatedAt, dirty",
        diapers: "id, childId, time, updatedAt, dirty",
        containers: "id, number, updatedAt, dirty",
        settings: "id, dirty",
      })
      .upgrade(async (tx) => {
        const now = nowIso();
        await tx
          .table("children")
          .toCollection()
          .modify((c: any) => {
            const older = ageInMonths(c.dateOfBirth, new Date()) >= FEEDS_AND_DIAPERS_DEFAULT_MAX_AGE_MONTHS;
            c.predictionsEnabled = c.predictionsEnabled ?? true;
            c.trackFeeds = c.trackFeeds ?? !older;
            c.trackDiapers = c.trackDiapers ?? !older;
            // Only a child whose cards start hidden differs from the cloud's
            // defaults, so only that row needs a newer timestamp to win.
            if (older) c.updatedAt = now;
            c.dirty = 1;
          });
        await tx
          .table("caregivers")
          .toCollection()
          .modify((c: any) => {
            c.deletedAt = c.deletedAt ?? null;
            c.dirty = 1;
          });
        // Marked dirty so the first sync offers them to the cloud; the sync
        // pulls first and never overwrites a newer cloud copy.
        await tx
          .table("sessions")
          .toCollection()
          .modify((s: any) => {
            s.dirty = 1;
          });
        await tx
          .table("notes")
          .toCollection()
          .modify((n: any) => {
            n.dirty = 1;
          });
      });
  }
}

export const db = new SleepTrackerDB();

/** Asks the browser not to clear this site's data on its own. Safe to call repeatedly. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

// --- Device caregiver identity (local to this browser/install, not auth) ---

const CAREGIVER_ID_KEY = "sleep-tracker:caregiver-id";

export function getDeviceCaregiverId(): string | null {
  return localStorage.getItem(CAREGIVER_ID_KEY);
}

export function setDeviceCaregiverId(id: string): void {
  localStorage.setItem(CAREGIVER_ID_KEY, id);
}

export function clearDeviceCaregiverId(): void {
  localStorage.removeItem(CAREGIVER_ID_KEY);
}

// --- Caregivers ---

export const MAX_CAREGIVERS = 4;

/** Names are compared ignoring case and stray spaces: "sarah " and "Sarah" are the same person. */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** The active caregiver with this name, if there is one. */
export async function findCaregiverByName(name: string, exceptId?: string): Promise<Caregiver | undefined> {
  const wanted = normalizeName(name);
  return (await db.caregivers.toArray()).find(
    (c) => !c.deletedAt && c.id !== exceptId && normalizeName(c.firstName) === wanted,
  );
}

/** Caregiver names are unique: asking for a name that is already in use returns that caregiver. */
export async function createCaregiver(firstName: string, avatar: string | null = null): Promise<Caregiver> {
  const existing = await findCaregiverByName(firstName);
  if (existing) return existing;
  const caregiver: Caregiver = { id: newId(), firstName: firstName.trim(), avatar, deletedAt: null, ...created() };
  await db.caregivers.put(caregiver);
  return caregiver;
}

/**
 * Two phones can each add the same name before they are joined. When that
 * happens the earliest one is kept and the others are marked removed
 * (their past entries keep the name). If this phone was using one of the
 * removed ones, it switches to the one that was kept. Returns true if
 * anything changed.
 */
export async function mergeDuplicateCaregivers(): Promise<boolean> {
  const all = await db.caregivers.toArray();
  const groups = new Map<string, Caregiver[]>();
  for (const c of all.filter((c) => !c.deletedAt)) {
    const key = normalizeName(c.firstName);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  let changed = false;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Every phone picks the same keeper, so they all end up agreeing.
    group.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const [keeper, ...extras] = group;
    for (const extra of extras) {
      await db.caregivers.update(extra.id, { deletedAt: nowIso(), ...stamp() });
      if (getDeviceCaregiverId() === extra.id) setDeviceCaregiverId(keeper.id);
      changed = true;
    }
  }
  // This phone's caregiver may have been merged away on another phone: follow the name to its keeper.
  const mine = all.find((c) => c.id === getDeviceCaregiverId());
  if (mine?.deletedAt) {
    const keeper = await findCaregiverByName(mine.firstName);
    if (keeper) setDeviceCaregiverId(keeper.id);
  }
  return changed;
}

/** Active caregivers by default; pass true to include removed ones (for naming old entries). */
export async function listCaregivers(includeRemoved = false): Promise<Caregiver[]> {
  const all = await db.caregivers.toArray();
  return includeRemoved ? all : all.filter((c) => !c.deletedAt);
}

export async function updateCaregiver(
  id: string,
  patch: Partial<Pick<Caregiver, "firstName" | "avatar">>,
): Promise<void> {
  if (patch.firstName !== undefined) {
    const taken = await findCaregiverByName(patch.firstName, id);
    if (taken) throw new Error(`There is already a caregiver called ${taken.firstName}.`);
    patch = { ...patch, firstName: patch.firstName.trim() };
  }
  await db.caregivers.update(id, { ...patch, ...stamp() });
}

/** Removed caregivers are kept (marked removed) so sync cannot bring them back and old entries keep their name. */
export async function removeCaregiver(id: string): Promise<void> {
  await db.caregivers.update(id, { deletedAt: nowIso(), ...stamp() });
  if (getDeviceCaregiverId() === id) clearDeviceCaregiverId();
}

// --- Children ---

export const MAX_CHILDREN = 4;

export async function createChild(
  name: string,
  dateOfBirth: string,
  overrides: Partial<Pick<Child, "avatar" | "typicalBedtime" | "typicalWakeTime" | "typicalNapCount">> = {},
): Promise<Child> {
  const ageMonths = ageInMonths(dateOfBirth, new Date());
  const older = ageMonths >= FEEDS_AND_DIAPERS_DEFAULT_MAX_AGE_MONTHS;
  const child: Child = {
    id: newId(),
    name,
    dateOfBirth,
    avatar: overrides.avatar ?? null,
    typicalBedtime: overrides.typicalBedtime ?? DEFAULT_BEDTIME,
    typicalWakeTime: overrides.typicalWakeTime ?? DEFAULT_WAKE_TIME,
    typicalNapCount: overrides.typicalNapCount ?? defaultNapCountForAge(ageMonths),
    hidden: false,
    predictionsEnabled: false, // a new child starts with predictions off
    trackFeeds: !older,
    trackDiapers: !older,
    ...created(),
  };
  await db.children.put(child);
  return child;
}

export async function listChildren(includeHidden = false): Promise<Child[]> {
  const all = await db.children.toArray();
  all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return includeHidden ? all : all.filter((c) => !c.hidden);
}

export async function updateChild(
  id: string,
  patch: Partial<
    Pick<
      Child,
      | "name"
      | "dateOfBirth"
      | "avatar"
      | "typicalBedtime"
      | "typicalWakeTime"
      | "typicalNapCount"
      | "predictionsEnabled"
      | "trackFeeds"
      | "trackDiapers"
      | "wakeWindowReminder"
      | "wakeWindowMin"
      | "wakeWindowMax"
    >
  >,
): Promise<void> {
  await db.children.update(id, { ...patch, ...stamp() });
}

export async function setChildHidden(id: string, hidden: boolean): Promise<void> {
  await db.children.update(id, { hidden, ...stamp() });
}

// --- Sleep sessions ---

export async function startSleepSession(
  childId: string,
  loggedBy: string | null,
  startTime = nowIso(),
): Promise<SleepSession> {
  const session: SleepSession = {
    id: newId(),
    childId,
    startTime,
    endTime: null,
    excluded: false,
    loggedBy,
    deletedAt: null,
    ...created(),
  };
  await db.sessions.put(session);
  return session;
}

export async function endSleepSession(id: string, endTime = nowIso()): Promise<void> {
  await db.sessions.update(id, { endTime, ...stamp() });
}

export async function addPastSleepSession(
  childId: string,
  loggedBy: string | null,
  startTime: string,
  endTime: string,
): Promise<SleepSession> {
  const session: SleepSession = {
    id: newId(),
    childId,
    startTime,
    endTime,
    excluded: false,
    loggedBy,
    deletedAt: null,
    ...created(),
  };
  await db.sessions.put(session);
  return session;
}

export async function updateSleepSession(
  id: string,
  patch: Partial<Pick<SleepSession, "startTime" | "endTime" | "excluded">>,
): Promise<void> {
  await db.sessions.update(id, { ...patch, ...stamp() });
}

/** Soft delete: hides the session everywhere immediately, but stays undoable for 5 minutes. */
export async function softDeleteSession(id: string): Promise<void> {
  await db.sessions.update(id, { deletedAt: nowIso(), ...stamp() });
}

export async function undoDeleteSession(id: string): Promise<void> {
  await db.sessions.update(id, { deletedAt: null, ...stamp() });
}

export const UNDO_WINDOW_MS = 5 * 60 * 1000;

export function isWithinUndoWindow(deletedAt: string): boolean {
  return Date.now() - new Date(deletedAt).getTime() < UNDO_WINDOW_MS;
}

export async function getRunningSession(childId: string): Promise<SleepSession | undefined> {
  const sessions = await db.sessions.where("childId").equals(childId).toArray();
  return sessions.find((s) => !s.deletedAt && s.endTime === null);
}

export async function listSessionsForChild(childId: string): Promise<SleepSession[]> {
  const sessions = await db.sessions.where("childId").equals(childId).toArray();
  return sessions.filter((s) => !s.deletedAt).sort((a, b) => a.startTime.localeCompare(b.startTime));
}

/** Soft-deleted sessions still inside their 5-minute undo window. */
export async function listRecentlyDeletedSessions(childId: string): Promise<SleepSession[]> {
  const sessions = await db.sessions.where("childId").equals(childId).toArray();
  return sessions.filter((s) => s.deletedAt && isWithinUndoWindow(s.deletedAt));
}

// --- Day notes ---

export async function getDayNote(childId: string, date: string): Promise<DayNote | undefined> {
  return db.notes.where("[childId+date]").equals([childId, date]).first();
}

export async function setDayNote(childId: string, date: string, text: string, author: string | null): Promise<void> {
  const existing = await getDayNote(childId, date);
  if (existing) {
    await db.notes.update(existing.id, { text, author, ...stamp() });
  } else {
    const note: DayNote = { id: newId(), childId, date, text, author, ...created() };
    await db.notes.put(note);
  }
}

// --- Diapers ---

export async function logDiaper(
  childId: string,
  kind: Diaper["kind"],
  loggedBy: string | null,
  time = nowIso(),
): Promise<Diaper> {
  const diaper: Diaper = { id: newId(), childId, time, kind, note: null, loggedBy, deletedAt: null, ...created() };
  await db.diapers.put(diaper);
  return diaper;
}

export async function updateDiaper(id: string, patch: Partial<Pick<Diaper, "time" | "kind" | "note">>): Promise<void> {
  await db.diapers.update(id, { ...patch, ...stamp() });
}

export async function setDiaperDeleted(id: string, deleted: boolean): Promise<void> {
  await db.diapers.update(id, { deletedAt: deleted ? nowIso() : null, ...stamp() });
}

export async function listDiapersForChild(childId: string): Promise<Diaper[]> {
  const rows = await db.diapers.where("childId").equals(childId).toArray();
  return rows.filter((d) => !d.deletedAt).sort((a, b) => a.time.localeCompare(b.time));
}

// --- Feeds ---

function blankFeed(childId: string, loggedBy: string | null): Feed {
  return {
    id: newId(),
    childId,
    kind: "nursing",
    startTime: nowIso(),
    endTime: null,
    leftSeconds: 0,
    rightSeconds: 0,
    activeSide: null,
    activeSince: null,
    firstSide: null,
    milkType: null,
    amountOz: null,
    containerId: null,
    note: null,
    loggedBy,
    deletedAt: null,
    ...created(),
  };
}

/** Seconds on each side right now, including the side that is still counting. */
export function nursingSeconds(feed: Feed, now: Date = new Date()): { left: number; right: number; total: number } {
  let left = feed.leftSeconds;
  let right = feed.rightSeconds;
  if (feed.activeSide && feed.activeSince) {
    const running = Math.max(0, (now.getTime() - new Date(feed.activeSince).getTime()) / 1000);
    if (feed.activeSide === "left") left += running;
    else right += running;
  }
  return { left, right, total: left + right };
}

/** Length of a finished feed in seconds: the timed sides if there are any, otherwise start to end. */
export function feedDurationSeconds(feed: Feed, now: Date = new Date()): number {
  const sides = nursingSeconds(feed, now).total;
  if (sides > 0) return sides;
  if (!feed.endTime) return 0;
  return Math.max(0, (new Date(feed.endTime).getTime() - new Date(feed.startTime).getTime()) / 1000);
}

/** Starts the nursing timer on one side. */
export async function startNursing(childId: string, side: Side, loggedBy: string | null): Promise<Feed> {
  const now = nowIso();
  const feed: Feed = { ...blankFeed(childId, loggedBy), startTime: now, activeSide: side, activeSince: now, firstSide: side };
  await db.feeds.put(feed);
  return feed;
}

/** Tapping the running side pauses it; tapping the other side switches to it. */
export async function tapNursingSide(id: string, side: Side): Promise<void> {
  const feed = await db.feeds.get(id);
  if (!feed || feed.endTime) return;
  const now = new Date();
  const banked = nursingSeconds(feed, now);
  const pausing = feed.activeSide === side;
  await db.feeds.update(id, {
    leftSeconds: Math.round(banked.left),
    rightSeconds: Math.round(banked.right),
    activeSide: pausing ? null : side,
    activeSince: pausing ? null : now.toISOString(),
    ...stamp(),
  });
}

/**
 * Moves the start of a timer that is still running, for a feed that began before the timer did
 * (or after). The difference goes onto, or comes off, the side the feed started on.
 */
export async function setNursingStart(id: string, startTime: string, now: Date = new Date()): Promise<void> {
  const feed = await db.feeds.get(id);
  if (!feed || feed.endTime) return;
  const side = feed.firstSide ?? feed.activeSide ?? "left";
  const extra = Math.round((new Date(feed.startTime).getTime() - new Date(startTime).getTime()) / 1000);
  // Bank what has been counted so far, then adjust the banked figure for the starting side.
  const counted = nursingSeconds(feed, now);
  const left = Math.round(counted.left) + (side === "left" ? extra : 0);
  const right = Math.round(counted.right) + (side === "right" ? extra : 0);
  await db.feeds.update(id, {
    startTime,
    leftSeconds: Math.max(0, left),
    rightSeconds: Math.max(0, right),
    activeSince: feed.activeSide ? now.toISOString() : null,
    firstSide: side,
    ...stamp(),
  });
}

export async function finishNursing(id: string, endTime: string = nowIso()): Promise<void> {
  const feed = await db.feeds.get(id);
  if (!feed) return;
  const banked = nursingSeconds(feed, new Date(endTime));
  await db.feeds.update(id, {
    leftSeconds: Math.round(banked.left),
    rightSeconds: Math.round(banked.right),
    activeSide: null,
    activeSince: null,
    endTime,
    ...stamp(),
  });
}

/** Undo for ending a timer: it carries on exactly as it was, as if Done had never been tapped. */
export async function resumeNursing(
  id: string,
  state: Pick<Feed, "activeSide" | "activeSince" | "leftSeconds" | "rightSeconds">,
): Promise<void> {
  await db.feeds.update(id, {
    activeSide: state.activeSide,
    activeSince: state.activeSince,
    leftSeconds: state.leftSeconds,
    rightSeconds: state.rightSeconds,
    endTime: null,
    ...stamp(),
  });
}

/** A nursing session entered after the fact. `firstSide` only needs giving when both sides have time. */
export async function addPastNursing(
  childId: string,
  loggedBy: string | null,
  startTime: string,
  leftMinutes: number,
  rightMinutes: number,
  firstSide?: Side | null,
  /** Later than start plus the side minutes when the feed had a break in it. */
  endTime?: string,
): Promise<Feed> {
  const totalMs = (leftMinutes + rightMinutes) * 60000;
  const feed: Feed = {
    ...blankFeed(childId, loggedBy),
    startTime,
    endTime: endTime ?? new Date(new Date(startTime).getTime() + totalMs).toISOString(),
    leftSeconds: leftMinutes * 60,
    rightSeconds: rightMinutes * 60,
    firstSide: firstSide !== undefined ? firstSide : leftMinutes > 0 ? "left" : rightMinutes > 0 ? "right" : null,
  };
  await db.feeds.put(feed);
  return feed;
}

export async function addBottle(
  childId: string,
  loggedBy: string | null,
  time: string,
  milkType: "pumped" | "formula",
  amountOz: number,
  containerId: string | null,
): Promise<Feed> {
  const feed: Feed = {
    ...blankFeed(childId, loggedBy),
    kind: "bottle",
    startTime: time,
    endTime: time,
    milkType,
    amountOz,
    containerId: milkType === "pumped" ? containerId : null,
  };
  await db.feeds.put(feed);
  if (feed.containerId) await recomputeContainer(feed.containerId);
  return feed;
}

export async function updateFeed(
  id: string,
  patch: Partial<
    Pick<Feed, "startTime" | "endTime" | "leftSeconds" | "rightSeconds" | "firstSide" | "amountOz" | "note">
  >,
): Promise<void> {
  const before = await db.feeds.get(id);
  await db.feeds.update(id, { ...patch, ...stamp() });
  if (before?.containerId) await recomputeContainer(before.containerId);
}

/** Deleting a pumped-milk bottle puts that milk back in its bag. */
export async function setFeedDeleted(id: string, deleted: boolean): Promise<void> {
  const feed = await db.feeds.get(id);
  if (!feed) return;
  await db.feeds.update(id, { deletedAt: deleted ? nowIso() : null, ...stamp() });
  if (feed.containerId) await recomputeContainer(feed.containerId);
}

export async function listFeedsForChild(childId: string): Promise<Feed[]> {
  const rows = await db.feeds.where("childId").equals(childId).toArray();
  return rows.filter((f) => !f.deletedAt).sort((a, b) => a.startTime.localeCompare(b.startTime));
}

// --- Milk bags ---

async function nextContainerNumber(): Promise<number> {
  // Includes deleted and used bags: a number is never handed out twice.
  const last = await db.containers.orderBy("number").last();
  return (last?.number ?? 0) + 1;
}

/** One pumping session split evenly into `bags` numbered bags. */
export async function addPump(
  totalOz: number,
  bags: number,
  location: MilkContainer["location"],
  loggedBy: string | null,
  pumpedAt: string = nowIso(),
): Promise<MilkContainer[]> {
  const count = Math.max(1, Math.round(bags));
  const each = Math.round((totalOz / count) * 100) / 100;
  const pumpId = newId();
  const first = await nextContainerNumber();
  const rows: MilkContainer[] = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      id: newId(),
      number: first + i,
      originalOz: each,
      amountOz: each,
      pumpedAt,
      pumpId,
      location,
      frozenAt: location === "freezer" ? pumpedAt : null,
      lastFedAt: null,
      status: "stored",
      loggedBy,
      deletedAt: null,
      ...created(),
    });
  }
  await db.containers.bulkPut(rows);
  return rows;
}

/** A single frozen bag with a caller-chosen id (used by imports, so the same pump always gets the same id). */
export async function addFrozenBagWithId(id: string, ounces: number, pumpedAt: string): Promise<MilkContainer> {
  const bag: MilkContainer = {
    id,
    number: await nextContainerNumber(),
    originalOz: ounces,
    amountOz: ounces,
    pumpedAt,
    pumpId: id,
    location: "freezer",
    frozenAt: pumpedAt,
    lastFedAt: null,
    status: "stored",
    loggedBy: null,
    deletedAt: null,
    ...created(),
  };
  await db.containers.put(bag);
  return bag;
}

export async function setPumpDeleted(pumpId: string, deleted: boolean): Promise<void> {
  const rows = (await db.containers.toArray()).filter((c) => c.pumpId === pumpId);
  for (const row of rows) {
    await db.containers.update(row.id, { deletedAt: deleted ? nowIso() : null, ...stamp() });
  }
}

export async function freezeContainer(id: string, at: string = nowIso()): Promise<void> {
  await db.containers.update(id, { location: "freezer", frozenAt: at, ...stamp() });
}

/** Undo for a freeze: back in the fridge as if it had never been frozen. */
export async function unfreezeContainer(id: string): Promise<void> {
  await db.containers.update(id, { location: "fridge", frozenAt: null, ...stamp() });
}

export async function setContainerDiscarded(id: string, discarded: boolean): Promise<void> {
  await db.containers.update(id, { status: discarded ? "discarded" : "stored", ...stamp() });
  if (!discarded) await recomputeContainer(id);
}

export async function updateContainer(
  id: string,
  patch: Partial<Pick<MilkContainer, "originalOz" | "pumpedAt" | "frozenAt">>,
): Promise<void> {
  await db.containers.update(id, { ...patch, ...stamp() });
  await recomputeContainer(id);
}

/**
 * A bag's remaining amount, "opened" time and location are worked out from
 * the bottles fed from it, so deleting or editing a bottle (on any phone)
 * always leaves the bag correct.
 */
export async function recomputeContainer(id: string): Promise<void> {
  const bag = await db.containers.get(id);
  if (!bag) return;
  const bottles = (await db.feeds.toArray()).filter((f) => f.containerId === id && !f.deletedAt);
  const fed = bottles.reduce((sum, f) => sum + (f.amountOz ?? 0), 0);
  const amountOz = Math.max(0, Math.round((bag.originalOz - fed) * 100) / 100);
  const lastFedAt = bottles.length ? bottles.map((f) => f.startTime).sort().at(-1)! : null;
  // Leftover from a frozen bag goes back in the fridge, not the freezer.
  const location: MilkContainer["location"] = bag.frozenAt && !lastFedAt ? "freezer" : "fridge";
  const status: MilkContainer["status"] =
    bag.status === "discarded" ? "discarded" : amountOz <= 0 ? "used" : "stored";
  if (
    amountOz === bag.amountOz &&
    lastFedAt === bag.lastFedAt &&
    location === bag.location &&
    status === bag.status
  ) {
    return;
  }
  await db.containers.update(id, { amountOz, lastFedAt, location, status, ...stamp() });
}

export async function recomputeAllContainers(): Promise<void> {
  const bags = await db.containers.toArray();
  for (const bag of bags) {
    if (!bag.deletedAt) await recomputeContainer(bag.id);
  }
}

export async function listContainers(): Promise<MilkContainer[]> {
  const rows = await db.containers.toArray();
  return rows.filter((c) => !c.deletedAt).sort((a, b) => a.number - b.number);
}

// --- Exact duplicates ---

/**
 * Removes entries that are exact copies of another: the same child with the
 * same kind of entry at the same times. Two real entries are never
 * identical like that; copies come from the same history being imported
 * separately on two devices. The copy created first is kept, the same
 * choice on every device, and the others are marked removed. Returns how
 * many were removed.
 */
export async function removeExactDuplicates(): Promise<number> {
  const minute = (iso: string | null) => (iso ? iso.slice(0, 16) : "");
  const now = nowIso();
  let removed = 0;

  async function sweep<T extends { id: string; createdAt: string; deletedAt: string | null }>(
    table: Table<T, string>,
    keyOf: (row: T) => string | null,
    afterRemove?: (row: T) => Promise<void>,
  ) {
    const groups = new Map<string, T[]>();
    for (const row of await table.toArray()) {
      if (row.deletedAt) continue;
      const key = keyOf(row);
      if (key === null) continue;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      for (const extra of group.slice(1)) {
        await table.update(extra.id, { deletedAt: now, ...stamp() } as any);
        if (afterRemove) await afterRemove(extra);
        removed++;
      }
    }
  }

  // A sleep or timer that is still running has no end yet and is left alone.
  await sweep(db.sessions, (s) => (s.endTime ? `${s.childId}|${minute(s.startTime)}|${minute(s.endTime)}` : null));
  await sweep(
    db.feeds,
    (f) =>
      f.endTime
        ? `${f.childId}|${f.kind}|${minute(f.startTime)}|${minute(f.endTime)}|${f.milkType ?? ""}|${f.amountOz ?? ""}|${f.containerId ?? ""}`
        : null,
    async (f) => {
      if (f.containerId) await recomputeContainer(f.containerId);
    },
  );
  await sweep(db.diapers, (d) => `${d.childId}|${d.kind}|${minute(d.time)}`);
  return removed;
}

// --- Family settings ---

export async function getFamilySettings(): Promise<FamilySettings> {
  const row = await db.settings.get("family");
  if (row) return row;
  // Defaults carry the oldest possible timestamp so any real setting wins a merge.
  const epoch = new Date(0).toISOString();
  return { ...DEFAULT_FAMILY_SETTINGS, createdAt: epoch, updatedAt: epoch };
}

export async function updateFamilySettings(
  patch: Partial<Pick<FamilySettings, "fridgeDays" | "freezerMonths" | "openedHours">>,
): Promise<void> {
  const current = await getFamilySettings();
  await db.settings.put({ ...current, ...patch, createdAt: current.createdAt, ...stamp() });
}
