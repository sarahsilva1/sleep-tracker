import { db, recomputeAllContainers } from "./db";
import { feedDurationSeconds, nursingSeconds } from "./db";
import { isNativeApp } from "./native";
import type { Child, Caregiver, SleepSession, DayNote, Feed, Diaper, MilkContainer, FamilySettings } from "./types";

const LAST_BACKUP_KEY = "sleep-tracker:last-backup";

/** When this phone last saved a full backup file (ms since epoch), or null. */
export function lastBackupAt(): number | null {
  const n = Number(localStorage.getItem(LAST_BACKUP_KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Hands a file to the person: a download in a browser; in the iPhone app, where there is
 * no downloads folder, the share sheet (Save to Files, AirDrop, Mail…).
 * Returns false if the share sheet was closed without choosing anything.
 */
async function saveFile(filename: string, content: string, mime: string): Promise<boolean> {
  if (isNativeApp) {
    const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
    const { Share } = await import("@capacitor/share");
    const { uri } = await Filesystem.writeFile({ path: filename, data: content, directory: Directory.Cache, encoding: Encoding.UTF8 });
    try {
      await Share.share({ title: filename, files: [uri] });
      return true;
    } catch {
      return false;
    }
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** One spreadsheet-friendly file with every entry, one row each. */
export async function exportCsv(): Promise<void> {
  const [children, caregivers, sessions, notes, feeds, diapers, containers] = await Promise.all([
    db.children.toArray(),
    db.caregivers.toArray(),
    db.sessions.toArray(),
    db.notes.toArray(),
    db.feeds.toArray(),
    db.diapers.toArray(),
    db.containers.toArray(),
  ]);
  const childName = new Map(children.map((c) => [c.id, c.name]));
  const caregiverName = new Map(caregivers.map((c) => [c.id, c.firstName]));
  const bagNumber = new Map(containers.map((c) => [c.id, c.number]));
  const who = (id: string | null) => (id ? (caregiverName.get(id) ?? "Removed caregiver") : "Imported");
  const kid = (id: string) => childName.get(id) ?? id;

  const rows: string[][] = [["type", "child", "start", "end", "details", "note", "logged_by"]];
  for (const s of sessions.filter((s) => !s.deletedAt)) {
    const mins = s.endTime ? Math.round((new Date(s.endTime).getTime() - new Date(s.startTime).getTime()) / 60000) : "";
    rows.push(["sleep", kid(s.childId), s.startTime, s.endTime ?? "", `${mins} min${s.excluded ? ", excluded from predictions" : ""}`, "", who(s.loggedBy)]);
  }
  for (const f of feeds.filter((f) => !f.deletedAt)) {
    if (f.kind === "nursing") {
      const sides = nursingSeconds(f);
      const details = `${Math.round(feedDurationSeconds(f) / 60)} min, left ${Math.round(sides.left / 60)}, right ${Math.round(sides.right / 60)}`;
      rows.push(["nursing", kid(f.childId), f.startTime, f.endTime ?? "", details, f.note ?? "", who(f.loggedBy)]);
    } else {
      const from = f.containerId ? ` from bag #${bagNumber.get(f.containerId) ?? "?"}` : "";
      rows.push(["bottle", kid(f.childId), f.startTime, "", `${f.amountOz ?? 0} oz ${f.milkType ?? ""}${from}`, f.note ?? "", who(f.loggedBy)]);
    }
  }
  for (const d of diapers.filter((d) => !d.deletedAt)) {
    rows.push(["diaper", kid(d.childId), d.time, "", d.kind, d.note ?? "", who(d.loggedBy)]);
  }
  for (const c of containers.filter((c) => !c.deletedAt)) {
    const details = `bag #${c.number}, ${c.originalOz} oz pumped, ${c.amountOz} oz left, ${c.status}, ${c.location}`;
    rows.push(["pump", "", c.pumpedAt, "", details, "", who(c.loggedBy)]);
  }
  for (const n of notes) {
    rows.push(["day note", kid(n.childId), n.date, "", "", n.text, who(n.author)]);
  }
  const body = [rows[0], ...rows.slice(1).sort((a, b) => a[2].localeCompare(b[2]))];
  await saveFile("sweetspot-entries.csv", body.map((r) => r.map(csvEscape).join(",")).join("\n"), "text/csv");
}

interface ExportPayload {
  app: "sweetspot";
  version: 2;
  exportedAt: string;
  children: Child[];
  caregivers: Caregiver[];
  sessions: SleepSession[];
  notes: DayNote[];
  feeds: Feed[];
  diapers: Diaper[];
  containers: MilkContainer[];
  settings: FamilySettings[];
}

const withoutDirty = <T extends { dirty?: 0 | 1 }>(rows: T[]): T[] => rows.map(({ dirty: _dirty, ...rest }) => rest as T);

/** A complete backup: everything on this phone, including removed entries, in one file. */
export async function exportJson(): Promise<void> {
  const [children, caregivers, sessions, notes, feeds, diapers, containers, settings] = await Promise.all([
    db.children.toArray(),
    db.caregivers.toArray(),
    db.sessions.toArray(),
    db.notes.toArray(),
    db.feeds.toArray(),
    db.diapers.toArray(),
    db.containers.toArray(),
    db.settings.toArray(),
  ]);
  const payload: ExportPayload = {
    app: "sweetspot",
    version: 2,
    exportedAt: new Date().toISOString(),
    children: withoutDirty(children),
    caregivers: withoutDirty(caregivers),
    sessions: withoutDirty(sessions),
    notes: withoutDirty(notes),
    feeds: withoutDirty(feeds),
    diapers: withoutDirty(diapers),
    containers: withoutDirty(containers),
    settings: withoutDirty(settings),
  };
  const stamp = payload.exportedAt.slice(0, 10);
  const saved = await saveFile(`sweetspot-backup-${stamp}.json`, JSON.stringify(payload, null, 2), "application/json");
  // Only count it as a backup if the file actually went somewhere.
  if (saved) localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
}

export interface ImportSummary {
  added: number;
  updated: number;
  unchanged: number;
}

/**
 * Restores from a backup file. It only ever adds or updates: an entry
 * already on this phone is replaced only when the backup's copy is newer,
 * and nothing is deleted. Backups from the earlier, sleep-only version of
 * the app are accepted too.
 */
export async function importJson(text: string): Promise<ImportSummary> {
  const payload = JSON.parse(text) as Partial<ExportPayload>;
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.children)) {
    throw new Error("This doesn't look like a SweetSpot backup file.");
  }
  const summary: ImportSummary = { added: 0, updated: 0, unchanged: 0 };

  async function merge(table: any, rows: any[] | undefined, fill: (row: any) => any = (r) => r) {
    for (const raw of rows ?? []) {
      if (!raw?.id || !raw.updatedAt) continue;
      const row = { ...fill(raw), dirty: 1 };
      const existing = await table.get(row.id);
      if (!existing) {
        await table.put(row);
        summary.added++;
      } else if (new Date(row.updatedAt) > new Date(existing.updatedAt)) {
        await table.put(row);
        summary.updated++;
      } else {
        summary.unchanged++;
      }
    }
  }

  await merge(db.caregivers, payload.caregivers, (c) => ({ deletedAt: null, ...c }));
  await merge(db.children, payload.children, (c) => ({ predictionsEnabled: true, trackFeeds: true, trackDiapers: true, ...c }));
  await merge(db.sessions, payload.sessions?.filter((s) => s.childId && s.startTime));
  await merge(db.notes, payload.notes);
  await merge(db.containers, payload.containers);
  await merge(db.feeds, payload.feeds);
  await merge(db.diapers, payload.diapers);
  await merge(db.settings, payload.settings);
  await recomputeAllContainers();
  return summary;
}
