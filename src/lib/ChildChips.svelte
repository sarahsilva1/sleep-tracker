<script lang="ts">
  import { appState } from "./appState.svelte";

  function asleep(childId: string): boolean {
    return (appState.sessionsByChild[childId] ?? []).some((s) => s.endTime === null);
  }
</script>

{#if appState.children.length > 1}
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
        {#if asleep(child.id)}<span class="zz" title="Asleep"></span>{/if}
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
