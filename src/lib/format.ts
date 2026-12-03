export function formatTime(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** "47m", "6h 3m", "2h". */
export function formatDuration(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** A running timer: "8:52", or "1:02:10" past the hour. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** "just now", "7m ago", "4h 24m ago", "3 days ago". */
export function agoText(value: Date | string, now: Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  const mins = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 24 * 60) return `${formatDuration(mins)} ago`;
  const days = Math.floor(mins / (24 * 60));
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** "Tue, Nov 17" from a YYYY-MM-DD key. */
export function formatDayTitle(dateKey: string): string {
  return new Date(dateKey + "T00:00:00").toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** "Nov 14". */
export function formatShortDate(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "4 oz", "2.5 oz". */
export function oz(amount: number): string {
  return `${Math.round(amount * 100) / 100} oz`;
}

/** Whole minutes, at least 1 for anything non-zero: used for nursing side times. */
export function minutesLabel(seconds: number): number {
  return seconds <= 0 ? 0 : Math.max(1, Math.round(seconds / 60));
}

/** Value for a datetime-local input, in the phone's own timezone. */
export function toLocalInput(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}
