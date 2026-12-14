import type { Table } from "dexie";
import { supabase, syncConfigured } from "./supabaseClient";
import { db, nowIso, recomputeAllContainers, removeExactDuplicates } from "./db";
import { syncState } from "./syncState.svelte";
import type { Child, Caregiver, SleepSession, DayNote, Feed, Diaper, MilkContainer, FamilySettings } from "./types";

const FAMILY_ID_KEY = "sleep-tracker:family-id";

export function getFamilyId(): string | null {
  return localStorage.getItem(FAMILY_ID_KEY);
}

export function hasJoinedFamily(): boolean {
  return getFamilyId() !== null;
}

function setFamilyId(id: string) {
  localStorage.setItem(FAMILY_ID_KEY, id);
}

export function leaveFamily() {
  localStorage.removeItem(FAMILY_ID_KEY);
}

async function ensureAnonymousSession(): Promise<void> {
  if (!supabase) throw new Error("Sync is not configured");
  const { data } = await supabase.auth.getSession();
  if (!data.session) {
    const { error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
  }
}

/** Creates a new family and returns the one-time setup code to share with the other caregiver. */
export async function createFamilyAndGetSetupCode(): Promise<string> {
  if (!supabase) throw new Error("Sync is not configured");
  await ensureAnonymousSession();
  const { data, error } = await supabase.rpc("create_family").single<{
    family_id: string;
    setup_code: string;
  }>();
  if (error || !data) throw error ?? new Error("Failed to create family");
  setFamilyId(data.family_id);
  await markEverythingDirty();
  return data.setup_code;
}

/** Redeems a setup code from the other caregiver's device, joining their family. */
export async function joinFamilyWithSetupCode(code: string): Promise<void> {
  if (!supabase) throw new Error("Sync is not configured");
  await ensureAnonymousSession();
  const { data, error } = await supabase.rpc("redeem_setup_code", { code: code.trim() }).single<string>();
  if (error || !data) throw error ?? new Error("Invalid or expired setup code");
  setFamilyId(data);
  await markEverythingDirty();
}

/** Mints an additional setup code for a 3rd/4th device, without creating a second family. */
export async function mintAdditionalSetupCode(): Promise<string> {
  if (!supabase) throw new Error("Sync is not configured");
  await ensureAnonymousSession();
  const { data, error } = await supabase.rpc("create_setup_code").single<string>();
  if (error || !data) throw error ?? new Error("Failed to create a new code");
  return data;
}

// --- Row mapping (camelCase local <-> snake_case remote) ---

/** Timestamps come back from the database in a different text format; store one format locally. */
function iso(value: string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

interface TableSpec<T extends { id: string; updatedAt: string; dirty?: 0 | 1 }> {
  remote: string;
  local: () => Table<T, string>;
  conflict: string;
  toRemote: (row: T, familyId: string) => Record<string, unknown>;
  fromRemote: (r: any) => T;
}

const caregiverSpec: TableSpec<Caregiver> = {
  remote: "caregivers",
  local: () => db.caregivers,
  conflict: "id",
  toRemote: (c, familyId) => ({
    id: c.id,
    family_id: familyId,
    first_name: c.firstName,
    avatar: c.avatar,
    deleted_at: c.deletedAt,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
  }),
  fromRemote: (r) => ({
    id: r.id,
    firstName: r.first_name,
    avatar: r.avatar,
    deletedAt: iso(r.deleted_at),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }),
};

const childSpec: TableSpec<Child> = {
  remote: "children",
  local: () => db.children,
  conflict: "id",
  toRemote: (c, familyId) => ({
    id: c.id,
    family_id: familyId,
    name: c.name,
    date_of_birth: c.dateOfBirth,
    avatar: c.avatar,
    typical_bedtime: c.typicalBedtime,
    typical_wake_time: c.typicalWakeTime,
    typical_nap_count: c.typicalNapCount,
    hidden: c.hidden,
    predictions_enabled: c.predictionsEnabled,
    track_feeds: c.trackFeeds,
    track_diapers: c.trackDiapers,
    wake_window_reminder: c.wakeWindowReminder ?? true,
    wake_window_min: c.wakeWindowMin ?? null,
    wake_window_max: c.wakeWindowMax ?? null,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
  }),
  fromRemote: (r) => ({
    id: r.id,
    name: r.name,
    dateOfBirth: r.date_of_birth,
    avatar: r.avatar,
    typicalBedtime: r.typical_bedtime,
    typicalWakeTime: r.typical_wake_time,
    typicalNapCount: r.typical_nap_count,
    hidden: r.hidden,
    predictionsEnabled: r.predictions_enabled ?? true,
    trackFeeds: r.track_feeds ?? true,
    trackDiapers: r.track_diapers ?? true,
    // Left out entirely when the cloud has no such columns yet, so this device's own values are kept.
    ...("wake_window_reminder" in r
      ? {
          wakeWindowReminder: r.wake_window_reminder ?? true,
          wakeWindowMin: r.wake_window_min ?? null,
          wakeWindowMax: r.wake_window_max ?? null,
        }
      : {}),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }),
};

const sessionSpec: TableSpec<SleepSession> = {
  remote: "sleep_sessions",
  local: () => db.sessions,
  conflict: "id",
  toRemote: (s, familyId) => ({
    id: s.id,
    family_id: familyId,
    child_id: s.childId,
    start_time: s.startTime,
    end_time: s.endTime,
    excluded: s.excluded,
    logged_by: s.loggedBy,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
    deleted_at: s.deletedAt,
  }),
  fromRemote: (r) => ({
    id: r.id,
    childId: r.child_id,
    startTime: iso(r.start_time)!,
    endTime: iso(r.end_time),
    excluded: r.excluded,
    loggedBy: r.logged_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    deletedAt: iso(r.deleted_at),
  }),
};

const noteSpec: TableSpec<DayNote> = {
  remote: "day_notes",
  local: () => db.notes,
  conflict: "id",
  toRemote: (n, familyId) => ({
    id: n.id,
    family_id: familyId,
    child_id: n.childId,
    date: n.date,
    text: n.text,
    author: n.author,
    created_at: n.createdAt,
    updated_at: n.updatedAt,
  }),
  fromRemote: (r) => ({
    id: r.id,
    childId: r.child_id,
    date: r.date,
    text: r.text,
    author: r.author,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }),
};

const containerSpec: TableSpec<MilkContainer> = {
  remote: "milk_containers",
  local: () => db.containers,
  conflict: "id",
  toRemote: (c, familyId) => ({
    id: c.id,
    family_id: familyId,
    number: c.number,
    original_oz: c.originalOz,
    amount_oz: c.amountOz,
    pumped_at: c.pumpedAt,
    pump_id: c.pumpId,
    location: c.location,
    frozen_at: c.frozenAt,
    last_fed_at: c.lastFedAt,
    status: c.status,
    logged_by: c.loggedBy,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
    deleted_at: c.deletedAt,
  }),
  fromRemote: (r) => ({
    id: r.id,
    number: r.number,
    originalOz: Number(r.original_oz),
    amountOz: Number(r.amount_oz),
    pumpedAt: iso(r.pumped_at)!,
    pumpId: r.pump_id,
    location: r.location,
    frozenAt: iso(r.frozen_at),
    lastFedAt: iso(r.last_fed_at),
    status: r.status,
    loggedBy: r.logged_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    deletedAt: iso(r.deleted_at),
  }),
};

const feedSpec: TableSpec<Feed> = {
  remote: "feeds",
  local: () => db.feeds,
  conflict: "id",
  toRemote: (f, familyId) => ({
    id: f.id,
    family_id: familyId,
    child_id: f.childId,
    kind: f.kind,
    start_time: f.startTime,
    end_time: f.endTime,
    left_seconds: Math.round(f.leftSeconds),
    right_seconds: Math.round(f.rightSeconds),
    active_side: f.activeSide,
    active_since: f.activeSince,
    first_side: f.firstSide,
    milk_type: f.milkType,
    amount_oz: f.amountOz,
    container_id: f.containerId,
    note: f.note,
    logged_by: f.loggedBy,
    created_at: f.createdAt,
    updated_at: f.updatedAt,
    deleted_at: f.deletedAt,
  }),
  fromRemote: (r) => ({
    id: r.id,
    childId: r.child_id,
    kind: r.kind,
    startTime: iso(r.start_time)!,
    endTime: iso(r.end_time),
    leftSeconds: r.left_seconds ?? 0,
    rightSeconds: r.right_seconds ?? 0,
    activeSide: r.active_side,
    activeSince: iso(r.active_since),
    firstSide: r.first_side,
    milkType: r.milk_type,
    amountOz: r.amount_oz === null || r.amount_oz === undefined ? null : Number(r.amount_oz),
    containerId: r.container_id,
    note: r.note,
    loggedBy: r.logged_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    deletedAt: iso(r.deleted_at),
  }),
};

const diaperSpec: TableSpec<Diaper> = {
  remote: "diapers",
  local: () => db.diapers,
  conflict: "id",
  toRemote: (d, familyId) => ({
    id: d.id,
    family_id: familyId,
    child_id: d.childId,
    time: d.time,
    kind: d.kind,
    note: d.note,
    logged_by: d.loggedBy,
    created_at: d.createdAt,
    updated_at: d.updatedAt,
    deleted_at: d.deletedAt,
  }),
  fromRemote: (r) => ({
    id: r.id,
    childId: r.child_id,
    time: iso(r.time)!,
    kind: r.kind,
    note: r.note,
    loggedBy: r.logged_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    deletedAt: iso(r.deleted_at),
  }),
};

const settingsSpec: TableSpec<FamilySettings> = {
  remote: "family_settings",
  local: () => db.settings,
  conflict: "family_id",
  toRemote: (s, familyId) => ({
    family_id: familyId,
    fridge_days: s.fridgeDays,
    freezer_months: s.freezerMonths,
    opened_hours: s.openedHours,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
  }),
  fromRemote: (r) => ({
    id: "family",
    fridgeDays: Number(r.fridge_days),
    freezerMonths: Number(r.freezer_months),
    openedHours: Number(r.opened_hours),
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }),
};

// Order matters for the cloud's references: people and children before the
// entries that point at them, milk bags before the bottles fed from them.
const SPECS: TableSpec<any>[] = [
  caregiverSpec,
  childSpec,
  sessionSpec,
  noteSpec,
  containerSpec,
  feedSpec,
  diaperSpec,
  settingsSpec,
];

async function markEverythingDirty(): Promise<void> {
  for (const spec of SPECS) {
    await spec
      .local()
      .toCollection()
      .modify((row: any) => {
        row.dirty = 1;
      });
  }
}

// --- Errors that mean "the cloud database predates this app version" ---

function isMissingTable(error: any): boolean {
  return error?.code === "PGRST205" || error?.code === "42P01";
}

/** Returns the missing column's name, or null if the error is something else. */
function missingColumn(error: any): string | null {
  const message: string = error?.message ?? "";
  if (error?.code === "PGRST204") {
    return /'([a-z_]+)' column/.exec(message)?.[1] ?? null;
  }
  if (error?.code === "42703") {
    return /column (?:[a-z_]+\.)?"?([a-z_]+)"? does not exist/.exec(message)?.[1] ?? null;
  }
  return null;
}

/** Set during a sync pass when the cloud database turns out to predate this app version. */
let oldSchemaSeen = false;
/** Tables that have no server_updated_at yet (database update not run): pulled in full instead. */
const noServerClock = new Set<string>();
/** Columns the cloud does not have yet, per table: left out of pushes until the database is updated. */
const unknownColumns = new Map<string, Set<string>>();

// --- Pull: bring down what changed in the cloud, newest edit wins ---

const PAGE = 1000;
/** Re-read a little before the last seen change, so a row written at the same moment is never skipped. */
const CURSOR_OVERLAP_MS = 60_000;

function cursorKey(familyId: string, table: string): string {
  return `sleep-tracker:sync-cursor:${familyId}:${table}`;
}

async function pull(spec: TableSpec<any>, familyId: string): Promise<number> {
  if (!supabase) return 0;
  const key = cursorKey(familyId, spec.remote);
  const cursor = localStorage.getItem(key);
  const rows: any[] = [];

  for (let from = 0; ; from += PAGE) {
    const incremental = !noServerClock.has(spec.remote);
    let query = supabase.from(spec.remote).select("*").eq("family_id", familyId);
    if (incremental) {
      if (cursor) {
        query = query.gt("server_updated_at", new Date(new Date(cursor).getTime() - CURSOR_OVERLAP_MS).toISOString());
      }
      query = query.order("server_updated_at", { ascending: true });
    }
    query = query.order(spec.conflict, { ascending: true });
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) {
      if (isMissingTable(error)) {
        oldSchemaSeen = true;
        return 0;
      }
      if (incremental && missingColumn(error) === "server_updated_at") {
        // Old database: fall back to reading the whole table.
        oldSchemaSeen = true;
        noServerClock.add(spec.remote);
        rows.length = 0;
        from = -PAGE;
        continue;
      }
      throw error;
    }
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  let changed = 0;
  let newest = cursor;
  const table = spec.local();
  for (const row of rows) {
    const remote = spec.fromRemote(row);
    await db.transaction("rw", table, async () => {
      const local = await table.get(remote.id);
      const remoteTime = new Date(remote.updatedAt).getTime();
      const localTime = local ? new Date(local.updatedAt).getTime() : -Infinity;
      if (!local || remoteTime > localTime) {
        // The cloud copy wins, field by field: anything it does not carry yet keeps its local value.
        await table.put({ ...local, ...remote, dirty: 0 });
        changed++;
      }
      // Otherwise the local copy is as new or newer: it stays, and if it is
      // marked as changed the push below sends it.
    });
    if (row.server_updated_at && (!newest || new Date(row.server_updated_at) > new Date(newest))) {
      newest = row.server_updated_at;
    }
  }
  if (newest && newest !== cursor) localStorage.setItem(key, newest);
  return changed;
}

// --- Push: send only what changed on this phone ---

const PUSH_CHUNK = 500;

async function push(spec: TableSpec<any>, familyId: string): Promise<void> {
  if (!supabase) return;
  const table = spec.local();
  const dirty = await table.where("dirty").equals(1).toArray();
  for (let i = 0; i < dirty.length; i += PUSH_CHUNK) {
    const chunk = dirty.slice(i, i + PUSH_CHUNK);
    for (;;) {
      const skip = unknownColumns.get(spec.remote);
      const payload = chunk.map((row) => {
        const remote = spec.toRemote(row, familyId);
        if (skip) for (const column of skip) delete remote[column];
        return remote;
      });
      const { error } = await supabase.from(spec.remote).upsert(payload, { onConflict: spec.conflict });
      if (!error) break;
      if (isMissingTable(error)) {
        oldSchemaSeen = true;
        return; // rows stay marked, and go up once the database is updated
      }
      const column = missingColumn(error);
      if (column && !skip?.has(column)) {
        oldSchemaSeen = true;
        unknownColumns.set(spec.remote, new Set([...(skip ?? []), column]));
        continue;
      }
      throw error;
    }
    // A push that had to leave columns out is not complete: keep those rows marked.
    if (unknownColumns.get(spec.remote)?.size) continue;
    for (const row of chunk) {
      await db.transaction("rw", table, async () => {
        const current = await table.get(row.id);
        // Only clear the mark if the row was not edited again while it was being sent.
        if (current && current.updatedAt === row.updatedAt) await table.update(row.id, { dirty: 0 });
      });
    }
  }
}

/**
 * If concurrent logging on two devices ever leaves more than one open
 * (unended) session for the same child, keep the earliest-starting one and
 * soft-delete the rest — recoverable via the same 5-minute undo as any
 * other deletion, so a wrong auto-merge can still be corrected.
 */
async function dedupeOpenSessions(): Promise<void> {
  const open = (await db.sessions.toArray()).filter((s) => !s.deletedAt && s.endTime === null);
  const byChild = new Map<string, SleepSession[]>();
  for (const s of open) byChild.set(s.childId, [...(byChild.get(s.childId) ?? []), s]);
  for (const sessions of byChild.values()) {
    if (sessions.length <= 1) continue;
    sessions.sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const dup of sessions.slice(1)) {
      await db.sessions.update(dup.id, { deletedAt: nowIso(), updatedAt: nowIso(), dirty: 1 });
    }
  }
}

/** Same rule for nursing timers: one running feed per child, the earliest wins. */
async function dedupeRunningFeeds(): Promise<void> {
  const running = (await db.feeds.toArray()).filter((f) => !f.deletedAt && f.kind === "nursing" && f.endTime === null);
  const byChild = new Map<string, Feed[]>();
  for (const f of running) byChild.set(f.childId, [...(byChild.get(f.childId) ?? []), f]);
  for (const feeds of byChild.values()) {
    if (feeds.length <= 1) continue;
    feeds.sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const dup of feeds.slice(1)) {
      await db.feeds.update(dup.id, { deletedAt: nowIso(), updatedAt: nowIso(), dirty: 1 });
    }
  }
}

const appliedListeners = new Set<() => void>();

/** Calls back whenever a sync brought new data onto this phone, so screens can refresh. */
export function onSyncApplied(listener: () => void): () => void {
  appliedListeners.add(listener);
  return () => appliedListeners.delete(listener);
}

async function syncOnce(): Promise<void> {
  const familyId = getFamilyId();
  if (!syncConfigured || !supabase || !familyId) return;
  await ensureAnonymousSession();

  // Re-check on every pass, so the app notices as soon as the database is updated.
  oldSchemaSeen = false;
  noServerClock.clear();
  unknownColumns.clear();

  // Pull first: anything newer in the cloud replaces the local copy before
  // this phone sends its own changes, so an old copy can never overwrite a
  // newer edit.
  let changed = 0;
  for (const spec of SPECS) changed += await pull(spec, familyId);
  if (changed > 0) {
    await dedupeOpenSessions();
    await dedupeRunningFeeds();
    await removeExactDuplicates();
    await recomputeAllContainers();
  }
  for (const spec of SPECS) await push(spec, familyId);

  syncState.needsDbUpdate = oldSchemaSeen;
  if (changed > 0) for (const listener of appliedListeners) listener();
}

let inFlight: Promise<void> | null = null;
let again = false;

/**
 * Syncs this phone with the cloud. Calls made while a sync is already
 * running share it, and trigger one more pass afterwards so nothing logged
 * mid-sync waits for the next timer.
 */
export function fullSync(): Promise<void> {
  if (!syncConfigured || !hasJoinedFamily()) return Promise.resolve();
  if (inFlight) {
    again = true;
    return inFlight;
  }
  syncState.syncing = true;
  inFlight = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
      syncState.markOk();
    } catch (err: any) {
      syncState.markFailed(navigator.onLine ? (err?.message ?? "Sync failed") : "Offline");
      throw err;
    } finally {
      syncState.syncing = false;
      syncState.attempted = true;
      inFlight = null;
    }
  })();
  return inFlight;
}

let pending: ReturnType<typeof setTimeout> | null = null;

/** Call after any local change: syncs shortly afterwards, batching quick successive edits. */
export function requestSync(): void {
  if (!syncConfigured || !hasJoinedFamily()) return;
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    fullSync().catch(() => {});
  }, 400);
}

let autoSyncStarted = false;

/** Syncs on load, on reconnect, when the app comes back to the foreground, and every 30 seconds while open. */
export function startAutoSync(): void {
  if (autoSyncStarted || !syncConfigured || !hasJoinedFamily()) return;
  autoSyncStarted = true;

  const run = () => fullSync().catch((err) => console.error("sync failed", err));
  run();
  window.addEventListener("online", run);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") run();
  });
  setInterval(() => {
    if (navigator.onLine && document.visibilityState === "visible") run();
  }, 30_000);
}
