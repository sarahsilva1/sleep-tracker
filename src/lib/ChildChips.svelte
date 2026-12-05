<script lang="ts">
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";

  function asleep(childId: string): boolean {
    return (appState.sessionsByChild[childId] ?? []).some((s) => s.endTime === null);
  }

  /** A nursing timer is open for this child (running or paused between sides). */
  function feeding(childId: string): boolean {
    return (appState.feedsByChild[childId] ?? []).some((f) => f.kind === "nursing" && f.endTime === null);
  }
</script>

<!-- Always shown, even for one child, so it is clear whose entries these are. -->
{#if appState.children.length > 0}
  <div class="kids" role="tablist" aria-label="Child">
    {#each appState.children as child (child.id)}
      <button
        class="kid"
        class:on={child.id === appState.selectedChildId}
        role="tab"
        aria-selected={child.id === appState.selectedChildId}
        onclick={() => appState.selectChild(child.id)}
      >
        {child.name}
        {#if feeding(child.id)}<span class="zz" role="img" aria-label="feeding"><Icon name="bottle" /></span>{/if}
        {#if asleep(child.id)}<span class="zz" role="img" aria-label="asleep"><Icon name="moon" /></span>{/if}
      </button>
    {/each}
  </div>
{:else}
  <div class="gap"></div>
{/if}

<style>
  .gap {
    height: 14px;
  }
</style>
