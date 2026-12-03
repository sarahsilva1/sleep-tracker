<script lang="ts">
  import Sheet from "./Sheet.svelte";
  import { appState } from "./appState.svelte";
  import { ui } from "./ui.svelte";
  import { setPumpDeleted } from "./db";
  import { expiryOf } from "./milk";
  import { formatTime, oz } from "./format";

  let { pumpId }: { pumpId: string } = $props();

  let bags = $derived(appState.containers.filter((c) => c.pumpId === pumpId));
  let first = $derived(bags[0] ?? null);
  let total = $derived(bags.reduce((sum, c) => sum + c.originalOz, 0));
  let numbers = $derived(bags.map((c) => `#${c.number}`).join("  "));
  let until = $derived(
    first
      ? expiryOf(first, appState.settings).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
      : "",
  );

  async function undo() {
    await setPumpDeleted(pumpId, true);
    await appState.changed(null);
    ui.close();
  }
</script>

<Sheet onClose={() => ui.close()}>
  {#if first}
    <div class="serif say">Saved. Write {bags.length === 1 ? "this on the bag" : "these on the bags"}.</div>
    <div class="big serif" class:many={bags.length > 2}>{numbers}</div>
    <div class="what">
      {oz(total)}{bags.length > 1 ? ` in ${bags.length} bags` : ""} · pumped {formatTime(first.pumpedAt)}
    </div>
    <div class="cdetail until">In the {first.location} until {until}</div>
    <div class="row milk">
      <button class="btn plain fixed" onclick={undo}>Undo</button>
      <button class="btn solid" onclick={() => ui.close()}>Done</button>
    </div>
  {/if}
</Sheet>

<style>
  .say {
    font-size: 22px;
  }
  .big {
    font-size: 96px;
    line-height: 1;
    color: var(--milk-d);
    margin: 10px 0 14px;
    letter-spacing: -0.03em;
    word-spacing: 0.1em;
  }
  .big.many {
    font-size: 52px;
    line-height: 1.15;
  }
  .what {
    font-size: 16px;
    font-weight: 650;
  }
  .until {
    font-size: 15px;
  }
  .row {
    margin-top: 18px;
  }
</style>
