<script lang="ts">
  import { dayKey, DAY_MS } from "./days";

  /**
   * A time field, with a date field beside it when the date matters. Both
   * are the browser's own visible controls (styled as chips), so they open
   * the phone's picker on a tap and can be typed into on a computer.
   */
  let {
    value,
    onChange,
    label = "Time",
    withDate = false,
  }: { value: string; onChange: (iso: string) => void; label?: string; withDate?: boolean } = $props();

  const pad = (n: number) => String(n).padStart(2, "0");
  let moment = $derived(new Date(value));
  let dateStr = $derived(dayKey(moment));
  let timeStr = $derived(`${pad(moment.getHours())}:${pad(moment.getMinutes())}`);
  // Without `withDate`, the date only appears once it is no longer today.
  let showDate = $derived(withDate || dateStr !== dayKey());

  function setTime(e: Event) {
    const raw = (e.target as HTMLInputElement).value;
    if (!raw) return;
    let next = new Date(`${dateStr}T${raw}`);
    // Time-only entry: a time later than now means the most recent time it was that o'clock (yesterday).
    if (!showDate && next.getTime() > Date.now()) next = new Date(next.getTime() - DAY_MS);
    onChange(next.toISOString());
  }

  function setDate(e: Event) {
    const raw = (e.target as HTMLInputElement).value;
    if (raw) onChange(new Date(`${raw}T${timeStr}`).toISOString());
  }
</script>

<span class="when">
  {#if showDate}
    <input class="tin" type="date" aria-label="{label}, date" value={dateStr} max={dayKey()} onchange={setDate} />
  {/if}
  <input class="tin" type="time" aria-label="{label}, time" value={timeStr} onchange={setTime} />
</span>
