/**
 * Every synced row carries `updatedAt` (last edit, device clock) and a local-only
 * `dirty` flag: 1 = changed on this device and not yet pushed, 0 = in step with the cloud.
 */
export interface Synced {
  id: string;
  createdAt: string; // ISO 8601 UTC
  updatedAt: string; // ISO 8601 UTC
  dirty?: 0 | 1;
}

export interface Child extends Synced {
  name: string;
  dateOfBirth: string; // YYYY-MM-DD
  avatar: string | null; // initials (e.g. "JS") or a single emoji
  typicalBedtime: string; // "HH:MM", 24h local time-of-day, no timezone
  typicalWakeTime: string; // "HH:MM", 24h local time-of-day, no timezone
  typicalNapCount: number; // 0-4, a soft expectation not a cap
  hidden: boolean; // hidden instead of deleted — data is retained
  predictionsEnabled: boolean; // show "Sleepy time near…" and wake estimates
  trackFeeds: boolean; // show the feed card and feed history
  trackDiapers: boolean; // show the diaper card and diaper history
  /** Show the wake window line on the sleep card (under one year old, predictions off). Missing means on. */
  wakeWindowReminder?: boolean;
  /** A hand-set wake window in minutes; both null or missing means "the usual for this age". */
  wakeWindowMin?: number | null;
  wakeWindowMax?: number | null;
}

export interface Caregiver extends Synced {
  firstName: string;
  avatar: string | null; // initials or a single emoji
  deletedAt: string | null; // removed caregivers are kept so old entries keep their name
}

export interface SleepSession extends Synced {
  childId: string;
  startTime: string; // ISO 8601 UTC
  endTime: string | null; // null while running
  excluded: boolean;
  loggedBy: string | null; // caregiver id, null for imported/unattributed
  deletedAt: string | null; // soft delete; null = active
}

export interface DayNote extends Synced {
  childId: string;
  date: string; // YYYY-MM-DD, local calendar day the note is about
  text: string;
  author: string | null; // caregiver id
}

export type Side = "left" | "right";

export interface Feed extends Synced {
  childId: string;
  kind: "nursing" | "bottle";
  startTime: string;
  endTime: string | null; // nursing: null while the timer runs. bottle: same as startTime
  // nursing
  leftSeconds: number; // banked time on each side (excludes the side currently running)
  rightSeconds: number;
  activeSide: Side | null; // side counting right now, null when paused or finished
  activeSince: string | null; // when the active side started counting
  firstSide: Side | null; // side the feed started on
  // bottle
  milkType: "pumped" | "formula" | null;
  amountOz: number | null;
  containerId: string | null; // milk bag a pumped bottle came from
  note: string | null;
  loggedBy: string | null;
  deletedAt: string | null;
}

export interface Diaper extends Synced {
  childId: string;
  time: string;
  kind: "wet" | "dirty";
  note: string | null;
  loggedBy: string | null;
  deletedAt: string | null;
}

/** One bag of pumped milk. Family-wide, not tied to a child. */
export interface MilkContainer extends Synced {
  number: number; // the number written on the bag; never reused
  originalOz: number;
  amountOz: number; // what is left
  pumpedAt: string;
  pumpId: string; // bags from the same pumping session share this
  location: "fridge" | "freezer";
  frozenAt: string | null;
  lastFedAt: string | null; // set once milk has been fed from the bag ("opened")
  status: "stored" | "used" | "discarded";
  loggedBy: string | null;
  deletedAt: string | null;
}

/** Family-wide settings, a single row with id "family". */
export interface FamilySettings extends Synced {
  fridgeDays: number;
  freezerMonths: number;
  openedHours: number;
}

export const DEFAULT_FAMILY_SETTINGS: Omit<FamilySettings, "createdAt" | "updatedAt"> = {
  id: "family",
  fridgeDays: 4,
  freezerMonths: 4,
  openedHours: 2,
};

export type SleepSlot = "nap1" | "nap2" | "nap3" | "nap4" | "bedtime";
