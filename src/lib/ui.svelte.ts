import type { SleepSession, Feed, Diaper } from "./types";

export type EntryKind = "sleep" | "nursing" | "bottle" | "diaper";

export type SheetState =
  // `only`: the sheet is for this one kind (no row of kinds to switch between).
  | { type: "add"; kind: EntryKind; dateKey: string; only?: boolean }
  | { type: "editSleep"; session: SleepSession }
  | { type: "editFeed"; feed: Feed }
  | { type: "editDiaper"; diaper: Diaper; focusNote?: boolean }
  // `addTo`: reached from the "Add to…" sheet for that day, so it keeps the row of kinds.
  | { type: "bottle"; time?: string; containerId?: string; addTo?: string }
  | { type: "pump" }
  | { type: "editBag"; containerId: string }
  | { type: "settlingTips"; childId: string }
  | { type: "pumpSaved"; pumpId: string };

/** Which bottom sheet is open, if any. One at a time. */
class Ui {
  sheet = $state<SheetState | null>(null);
  /** The entry just deleted from an edit sheet, offered back as an Undo toast for a few seconds. */
  deleted = $state<{ label: string; restore: () => Promise<void> } | null>(null);
  /** A feed just saved from a sheet opened on Today, for the feed card to offer Edit and Undo on. */
  savedFeed = $state<{ id: string; childId: string; text: string; at: number } | null>(null);
  #timer: ReturnType<typeof setTimeout> | null = null;

  offerUndo(label: string, restore: () => Promise<void>) {
    this.deleted = { label, restore };
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => (this.deleted = null), 10_000);
  }

  open(sheet: SheetState) {
    this.sheet = sheet;
  }

  close() {
    this.sheet = null;
  }
}

export const ui = new Ui();
