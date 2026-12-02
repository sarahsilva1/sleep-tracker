const LAST_OK_KEY = "sleep-tracker:last-sync-ok";

/** How long without a successful sync before the app warns about it. */
export const SYNC_STALE_MS = 60 * 60 * 1000;

function readLastOk(): number | null {
  const raw = localStorage.getItem(LAST_OK_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : null;
}

class SyncState {
  /** Time of the last sync that finished without an error (ms since epoch). */
  lastOkAt = $state<number | null>(readLastOk());
  syncing = $state(false);
  /** True once this run of the app has finished at least one sync attempt. */
  attempted = $state(false);
  error = $state<string | null>(null);
  /** The cloud database is missing the tables or columns this version needs. */
  needsDbUpdate = $state(false);

  markOk() {
    this.lastOkAt = Date.now();
    this.error = null;
    localStorage.setItem(LAST_OK_KEY, String(this.lastOkAt));
  }

  markFailed(message: string) {
    this.error = message;
  }

  /** Whether to warn: joined, tried at least once this run, and nothing has succeeded for an hour. */
  isStale(joined: boolean, now: number): boolean {
    if (!joined || !this.attempted || this.syncing) return false;
    if (this.lastOkAt === null) return this.error !== null;
    return now - this.lastOkAt > SYNC_STALE_MS;
  }
}

export const syncState = new SyncState();
