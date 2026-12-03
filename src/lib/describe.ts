import { feedDurationSeconds, nursingSeconds } from "./db";
import { formatDuration, formatTime, minutesLabel, oz } from "./format";
import type { Feed, Diaper, SleepSession, MilkContainer } from "./types";

/** "L 12m · R 15m", "L 28m", or "" when the sides were never recorded. */
export function sidesText(feed: Feed, now: Date = new Date()): string {
  const { left, right } = nursingSeconds(feed, now);
  const parts: string[] = [];
  if (left > 0) parts.push(`L ${minutesLabel(left)}m`);
  if (right > 0) parts.push(`R ${minutesLabel(right)}m`);
  // Show them in the order the feed happened.
  if (feed.firstSide === "right") parts.reverse();
  return parts.join(" · ");
}

export function feedTitle(feed: Feed, containers: MilkContainer[] = [], now: Date = new Date()): string {
  if (feed.kind === "nursing") {
    if (!feed.endTime) return "Nursing now";
    return `Nursed ${Math.max(1, Math.round(feedDurationSeconds(feed, now) / 60))} min`;
  }
  const amount = oz(feed.amountOz ?? 0);
  if (feed.milkType === "formula") return `Bottle · ${amount} formula`;
  const bag = containers.find((c) => c.id === feed.containerId);
  return bag ? `Bottle · ${amount} from #${bag.number}` : `Bottle · ${amount} pumped milk`;
}

export function feedTimeText(feed: Feed): string {
  if (feed.kind === "bottle") return formatTime(feed.startTime);
  if (!feed.endTime) return `since ${formatTime(feed.startTime)}`;
  return `${formatTime(feed.startTime)} – ${formatTime(feed.endTime)}`;
}

export function diaperTitle(diaper: Diaper): string {
  return diaper.kind === "wet" ? "Wet diaper" : "Dirty diaper";
}

export function sleepTitle(session: SleepSession, now: Date = new Date()): string {
  const end = session.endTime ? new Date(session.endTime) : now;
  const minutes = (end.getTime() - new Date(session.startTime).getTime()) / 60000;
  return session.endTime ? `Slept ${formatDuration(minutes)}` : `Asleep for ${formatDuration(minutes)}`;
}

export function sleepTimeText(session: SleepSession): string {
  if (!session.endTime) return `since ${formatTime(session.startTime)}`;
  return `${formatTime(session.startTime)} – ${formatTime(session.endTime)}`;
}

/** "6:16 – 7:00 AM": a time range with the AM/PM written once when both ends share it. */
export function compactRange(start: string, end: string): string {
  const a = formatTime(start);
  const b = formatTime(end);
  const suffix = /\s?[AP]M$/i;
  const sameHalf = suffix.exec(a)?.[0].trim().toUpperCase() === suffix.exec(b)?.[0].trim().toUpperCase();
  return sameHalf && suffix.test(a) ? `${a.replace(suffix, "")} – ${b}` : `${a} – ${b}`;
}
