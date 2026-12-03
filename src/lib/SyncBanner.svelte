<script lang="ts">
  import { clock } from "./clock.svelte";
  import { syncState } from "./syncState.svelte";
  import { fullSync, hasJoinedFamily } from "./sync";
  import { formatTime, formatShortDate } from "./format";
  import { dayKey } from "./days";

  let stale = $derived(syncState.isStale(hasJoinedFamily(), clock.now.getTime()));

  let since = $derived.by(() => {
    if (syncState.lastOkAt === null) return "Not synced yet";
    const d = new Date(syncState.lastOkAt);
    const sameDay = dayKey(d) === dayKey(clock.now);
    return `Not synced since ${sameDay ? formatTime(d) : formatShortDate(d)}`;
  });
</script>

{#if stale}
  <div class="banner" role="status">
    <span class="bang">!</span>
    <div class="x">{since}<small>Entries are safe on this device.</small></div>
    <button class="go" onclick={() => fullSync().catch(() => {})}>Retry</button>
  </div>
{/if}
