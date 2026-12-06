<script lang="ts">
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { SavedNote } from "./savedNote.svelte";
  import { freezeContainer, unfreezeContainer, setContainerDiscarded } from "./db";
  import { bagDetail, bagLabel, canFreeze, isExpired, isOpened, lastDayBags, storedBags, whyNotFreezable } from "./milk";
  import { oz } from "./format";
  import type { MilkContainer } from "./types";

  const FREEZER_PREVIEW = 4;

  let windows = $derived(appState.settings);
  let bags = $derived(storedBags(appState.containers, windows));
  let fridge = $derived(bags.filter((b) => b.location === "fridge"));
  let freezer = $derived(bags.filter((b) => b.location === "freezer"));
  let good = (list: MilkContainer[]) =>
    list.filter((b) => !isExpired(b, windows, clock.now)).reduce((sum, b) => sum + b.amountOz, 0);
  let nudges = $derived(lastDayBags(appState.containers, windows, clock.now));

  let openId = $state<string | null>(null);
  let showAllFrozen = $state(false);
  const note = new SavedNote<{ text: string; id: string; undo: "discard" | "freeze" }>();

  let anyFeeders = $derived(appState.children.some((c) => c.trackFeeds));

  async function freeze(bag: MilkContainer) {
    await freezeContainer(bag.id);
    openId = null;
    note.show({ text: `Moved #${bag.number} to the freezer`, id: bag.id, undo: "freeze" });
    await appState.changed(null);
  }

  async function discard(bag: MilkContainer) {
    await setContainerDiscarded(bag.id, true);
    openId = null;
    note.show({ text: `Discarded #${bag.number}`, id: bag.id, undo: "discard" });
    await appState.changed(null);
  }

  async function undo() {
    const n = note.current;
    if (!n) return;
    if (n.undo === "discard") await setContainerDiscarded(n.id, false);
    else await unfreezeContainer(n.id);
    note.clear();
    await appState.changed(null);
  }
</script>

{#snippet bagRow(bag: MilkContainer)}
  {@const label = bagLabel(bag, windows, clock.now)}
  {@const open = openId === bag.id}
  <div class="bagwrap" class:open>
    <button class="srow" aria-expanded={open} onclick={() => (openId = open ? null : bag.id)}>
      <span class="num serif">#{bag.number}</span>
      <span class="x">
        <span class="a">{isOpened(bag) ? `${oz(bag.amountOz)} left of ${oz(bag.originalOz)}` : oz(bag.amountOz)}</span>
        <span class="b">{bagDetail(bag, clock.now)}</span>
      </span>
      <span class="tag {label.tone}">{label.text}</span>
    </button>
    {#if open}
      <div class="row acts">
        {#if anyFeeders}
          <button class="btn solid feed" onclick={() => ui.open({ type: "bottle", containerId: bag.id })}>Feed</button>
        {/if}
        <button class="btn milk" disabled={!canFreeze(bag, windows, clock.now)} onclick={() => freeze(bag)}>Freeze</button>
        <button class="btn milk" onclick={() => ui.open({ type: "editBag", containerId: bag.id })}>Edit</button>
        <button class="btn danger" onclick={() => discard(bag)}>Discard</button>
      </div>
      {#if !canFreeze(bag, windows, clock.now) && bag.location === "fridge"}
        <p class="hint why">{whyNotFreezable(bag, windows, clock.now)}</p>
      {/if}
    {/if}
  </div>
{/snippet}

<div class="screen">
  <div class="top">
    <h1 class="title serif">Milk stash</h1>
    <button class="btn solid sm milk" onclick={() => ui.open({ type: "pump" })}>Pump</button>
  </div>

  {#if bags.length === 0}
    <div class="empty">
      <div class="badge big milk"><Icon name="bag" /></div>
      <div class="serif">No milk stored yet</div>
      <p>Tap Pump after a session. Each bag gets a number to write on it.</p>
    </div>
  {:else}
    <p class="sum">{oz(good(fridge))} ready in the fridge · {oz(good(freezer))} in the freezer</p>

    {#each nudges as bag (bag.id)}
      <div class="banner" role="status">
        <span class="bang">!</span>
        <div class="x">#{bag.number}: freeze or use today<small>{oz(bag.amountOz)} · {bagLabel(bag, windows, clock.now).text}</small></div>
        <button class="go" onclick={() => freeze(bag)}>Freeze</button>
      </div>
    {/each}

    {#if note.current}
      <div class="note undo" role="status">
        <div class="nt">{note.current.text}</div>
        <button class="nchip end" onclick={undo}>Undo</button>
      </div>
    {/if}

    {#if fridge.length > 0}
      <div class="sec"><h2 class="serif">Fridge</h2><span>{fridge.length} bag{fridge.length === 1 ? "" : "s"}</span></div>
      <div class="list">{#each fridge as bag (bag.id)}{@render bagRow(bag)}{/each}</div>
    {/if}

    {#if freezer.length > 0}
      <div class="sec"><h2 class="serif">Freezer</h2><span>{freezer.length} bag{freezer.length === 1 ? "" : "s"}</span></div>
      <div class="list">
        {#each showAllFrozen ? freezer : freezer.slice(0, FREEZER_PREVIEW) as bag (bag.id)}{@render bagRow(bag)}{/each}
        {#if !showAllFrozen && freezer.length > FREEZER_PREVIEW}
          <button class="showmore" onclick={() => (showAllFrozen = true)}>Show {freezer.length - FREEZER_PREVIEW} more</button>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .sum {
    font-size: 15px;
    color: var(--muted);
    margin: 8px 0 12px;
  }
  .srow {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 54px;
    padding: 6px 0;
  }
  .bagwrap {
    border-bottom: 1px solid var(--line);
  }
  .bagwrap:last-child {
    border-bottom: 0;
  }
  .bagwrap.open {
    background: var(--milk-t);
    border-radius: 18px;
    margin: 6px -8px;
    padding: 0 8px 10px;
    border-bottom: 0;
  }
  .num {
    font-size: 20px;
    color: var(--milk-d);
    width: 46px;
    flex: none;
  }
  .x {
    flex: 1;
    display: flex;
    flex-direction: column;
  }
  .a {
    font-size: 16px;
    font-weight: 650;
  }
  .b {
    font-size: 14px;
    color: var(--muted);
  }
  .acts {
    margin-top: 0;
  }
  /* Four actions share the row, so they sit a little tighter than buttons elsewhere. */
  .acts {
    gap: 6px;
  }
  .acts .btn {
    height: 42px;
    padding: 0 6px;
    font-size: 15px;
  }
  .why {
    margin: 8px 2px 0;
  }
  .showmore {
    width: 100%;
    height: 46px;
    font-size: 15px;
    color: var(--muted);
    text-align: left;
  }
  .note.undo {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 0 4px;
  }
  .empty {
    text-align: center;
    padding: 110px 28px 0;
  }
  .empty .serif {
    font-size: 22px;
    margin-top: 14px;
  }
  .empty p {
    font-size: 16px;
    color: var(--muted);
    line-height: 1.45;
    margin: 8px 0 0;
  }
  .badge.big {
    margin: 0 auto;
    width: 64px;
    height: 64px;
    border-radius: 32px;
    background: var(--t);
  }
  h2 {
    font-weight: 560;
  }
</style>
