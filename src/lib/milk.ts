import { dayKey, dayStart, DAY_MS } from "./days";
import { formatDuration, formatShortDate } from "./format";
import type { MilkContainer, FamilySettings } from "./types";

type Windows = Pick<FamilySettings, "fridgeDays" | "freezerMonths" | "openedHours">;

export function isOpened(bag: MilkContainer): boolean {
  return bag.lastFedAt !== null;
}

/**
 * When a bag stops being good:
 *  - opened (fed from): a set number of hours after the last feed from it
 *  - frozen: a set number of months after it went in the freezer
 *  - in the fridge: a set number of days after it was pumped
 */
export function expiryOf(bag: MilkContainer, windows: Windows): Date {
  if (bag.lastFedAt) return new Date(new Date(bag.lastFedAt).getTime() + windows.openedHours * 3600_000);
  if (bag.location === "freezer" && bag.frozenAt) {
    const d = new Date(bag.frozenAt);
    const whole = Math.floor(windows.freezerMonths);
    d.setMonth(d.getMonth() + whole);
    return new Date(d.getTime() + (windows.freezerMonths - whole) * 30 * DAY_MS);
  }
  return new Date(new Date(bag.pumpedAt).getTime() + windows.fridgeDays * DAY_MS);
}

export function isExpired(bag: MilkContainer, windows: Windows, now: Date): boolean {
  return expiryOf(bag, windows).getTime() <= now.getTime();
}

/** Whole calendar days from today to the expiry date: 0 = expires today, 1 = tomorrow. */
function calendarDaysLeft(expiry: Date, now: Date): number {
  return Math.round((dayStart(dayKey(expiry)).getTime() - dayStart(dayKey(now)).getTime()) / DAY_MS);
}

/** Only unopened milk still inside its fridge window can go in the freezer. */
export function canFreeze(bag: MilkContainer, windows: Windows, now: Date): boolean {
  return bag.status === "stored" && bag.location === "fridge" && !isOpened(bag) && !isExpired(bag, windows, now);
}

export function whyNotFreezable(bag: MilkContainer, windows: Windows, now: Date): string {
  if (bag.location === "freezer") return "Already in the freezer.";
  if (isOpened(bag)) return "Opened milk can't be frozen.";
  if (isExpired(bag, windows, now)) return "Expired milk can't be frozen.";
  return "";
}

export interface BagLabel {
  text: string;
  tone: "" | "warn" | "exp";
}

export function bagLabel(bag: MilkContainer, windows: Windows, now: Date): BagLabel {
  const expiry = expiryOf(bag, windows);
  const msLeft = expiry.getTime() - now.getTime();
  if (msLeft <= 0) return { text: "Expired", tone: "exp" };
  if (isOpened(bag)) return { text: `${formatDuration(msLeft / 60000)} left`, tone: "warn" };
  if (bag.location === "freezer") {
    return { text: `Until ${formatShortDate(expiry)}`, tone: msLeft < 7 * DAY_MS ? "warn" : "" };
  }
  const days = calendarDaysLeft(expiry, now);
  if (days <= 0) return { text: `${formatDuration(msLeft / 60000)} left`, tone: "warn" };
  return { text: `${days} day${days === 1 ? "" : "s"} left`, tone: days <= 1 ? "warn" : "" };
}

/** "Pumped Nov 14", "Pumped today", "Frozen Oct 2", "Opened 8:05 AM". */
export function bagDetail(bag: MilkContainer, now: Date): string {
  const day = (iso: string) => (dayKey(new Date(iso)) === dayKey(now) ? "today" : formatShortDate(iso));
  if (bag.lastFedAt) {
    const t = new Date(bag.lastFedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return `Opened ${dayKey(new Date(bag.lastFedAt)) === dayKey(now) ? t : formatShortDate(bag.lastFedAt)}`;
  }
  if (bag.location === "freezer" && bag.frozenAt) return `Frozen ${day(bag.frozenAt)}`;
  return `Pumped ${day(bag.pumpedAt)}`;
}

/** Bags still holding milk, soonest to expire first. */
export function storedBags(bags: MilkContainer[], windows: Windows): MilkContainer[] {
  return bags
    .filter((b) => b.status === "stored" && b.amountOz > 0)
    .sort((a, b) => expiryOf(a, windows).getTime() - expiryOf(b, windows).getTime());
}

/** Unopened fridge bags on their last day: worth freezing or using today. */
export function lastDayBags(bags: MilkContainer[], windows: Windows, now: Date): MilkContainer[] {
  return storedBags(bags, windows).filter(
    (b) => canFreeze(b, windows, now) && calendarDaysLeft(expiryOf(b, windows), now) <= 1,
  );
}

/** Whether the Milk tab should show its "!" badge. */
export function milkNeedsAttention(bags: MilkContainer[], windows: Windows, now: Date): boolean {
  return (
    lastDayBags(bags, windows, now).length > 0 || storedBags(bags, windows).some((b) => isExpired(b, windows, now))
  );
}
