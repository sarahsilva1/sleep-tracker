<script lang="ts">
  import { appState } from "./appState.svelte";
  import type { EntryKind } from "./ui.svelte";

  /** The row of entry kinds at the top of the "Add to…" sheets, limited to what the selected child tracks. */
  let { kind, onPick }: { kind: EntryKind; onPick: (kind: EntryKind) => void } = $props();

  const child = appState.selectedChild;
  const KINDS: { id: EntryKind; label: string; tone: string }[] = [
    { id: "sleep", label: "Sleep", tone: "sleep" },
    ...(child?.trackFeeds
      ? ([
          { id: "nursing", label: "Nursing", tone: "feed" },
          { id: "bottle", label: "Bottle", tone: "feed" },
        ] as const)
      : []),
    ...(child?.trackDiapers ? ([{ id: "diaper", label: "Diaper", tone: "diaper" }] as const) : []),
  ];
</script>

{#if KINDS.length > 1}
  <div class="tchips">
    {#each KINDS as k (k.id)}
      <button class="tchip {k.tone}" aria-pressed={kind === k.id} onclick={() => onPick(k.id)}>{k.label}</button>
    {/each}
  </div>
{/if}
