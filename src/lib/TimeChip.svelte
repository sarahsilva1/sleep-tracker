<script lang="ts">
  import Icon from "./Icon.svelte";
  import { formatTime, formatShortDate, toLocalInput, fromLocalInput } from "./format";
  import { dayKey } from "./days";

  let {
    value,
    onChange,
    label = "Time",
    contextDay = dayKey(),
  }: { value: string; onChange: (iso: string) => void; label?: string; contextDay?: string } = $props();

  // The date is only spelled out when it differs from the day being looked at.
  let text = $derived(
    dayKey(new Date(value)) === contextDay ? formatTime(value) : `${formatShortDate(value)}, ${formatTime(value)}`,
  );

  function onInput(e: Event) {
    const raw = (e.target as HTMLInputElement).value;
    if (raw) onChange(fromLocalInput(raw));
  }
</script>

<span class="timechip">
  {text}<Icon name="down" />
  <input type="datetime-local" aria-label={label} value={toLocalInput(value)} max={toLocalInput(new Date())} onchange={onInput} />
</span>
