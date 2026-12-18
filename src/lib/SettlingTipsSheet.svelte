<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { ui } from "./ui.svelte";
  import { settlingTips, textRuns } from "./wakeWindow";

  /** A short list of ways to settle a baby who is near, or past, the end of a wake window. Text only. */
  let props: { childId: string } = $props();
  // Read once on purpose: this sheet is created fresh every time it opens.
  const child = untrack(() => appState.children.find((c) => c.id === props.childId) ?? null);
  const content = child ? settlingTips(child, new Date()) : null;
</script>

{#snippet marked(text: string)}
  {#each textRuns(text) as run, i (i)}{#if run.bold}<b>{run.text}</b>{:else}{run.text}{/if}{/each}
{/snippet}

<Sheet onClose={() => ui.close()}>
  {#if child && content}
    <div class="stitle sleep">
      <div class="badge"><Icon name="moon" /></div>
      <div class="serif name">Settling {child.name}</div>
      <button class="ibtn" aria-label="Close tips" onclick={() => ui.close()}><Icon name="close" /></button>
    </div>
    <p class="lead">Here's what usually helps:</p>
    <ul>
      {#each content.tips as tip (tip)}
        <li>{@render marked(tip)}</li>
      {/each}
    </ul>
    <p class="doctor">{@render marked(content.doctor)}</p>
    <div class="row">
      <button class="btn plain" onclick={() => ui.close()}>Close</button>
    </div>
  {/if}
</Sheet>

<style>
  .stitle {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 10px;
  }
  .stitle .badge {
    background: var(--t);
  }
  .name {
    font-size: 22px;
    flex: 1;
  }
  b {
    font-weight: 700;
  }
  .lead {
    font-size: 15px;
    color: var(--muted);
  }
  ul {
    margin: 8px 0 0;
    padding-left: 20px;
  }
  li {
    font-size: 16px;
    line-height: 1.4;
    margin-bottom: 9px;
  }
  .doctor {
    margin-top: 6px;
    padding: 12px 14px;
    border-radius: 14px;
    background: var(--chip);
    font-size: 15px;
    line-height: 1.4;
  }
  .row {
    margin-top: 16px;
  }
</style>
