<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { sleepGapMinutes, paceLevel, paceMessage, paceHiddenUntil, hidePace } from "./sleepPace";

  /**
   * Shown only when today's sleep is well off usual for this time of day; silent when
   * on track. The × hides it for an hour on this device. Lives inside the per-child
   * block on Today, so it is rebuilt whenever another child is selected.
   */
  let child = $derived(appState.selectedChild);
  // Worked out once a minute rather than on every tick of the shared clock.
  let minute = $derived(Math.floor(clock.now.getTime() / 60000));
  let level = $derived(child ? paceLevel(sleepGapMinutes(appState.selectedSessions, new Date(minute * 60000))) : null);

  let hiddenUntil = $state(untrack(() => (child ? paceHiddenUntil(child.id) : 0)));
  let shown = $derived(level !== null && minute * 60000 >= hiddenUntil);

  function hide() {
    if (child) hiddenUntil = hidePace(child.id, new Date());
  }
</script>

{#if shown && child && level}
  <div class="banner" role="status">
    <span class="bang">!</span>
    <div class="x">{paceMessage(child.name, level)}</div>
    <button class="go hide" aria-label="Hide this for an hour" onclick={hide}><Icon name="close" /></button>
  </div>
{/if}

<style>
  .hide {
    width: 36px;
    padding: 0;
    justify-content: center;
  }
</style>
