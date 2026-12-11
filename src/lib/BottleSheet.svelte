<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import Icon from "./Icon.svelte";
  import TimeChip from "./TimeChip.svelte";
  import Stepper from "./Stepper.svelte";
  import KindChips from "./KindChips.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { addBottle, nowIso } from "./db";
  import { bagLabel, isExpired, storedBags } from "./milk";
  import { formatDayTitle, formatShortDate, formatTime, oz } from "./format";
  import { dayKey } from "./days";
  import type { MilkContainer } from "./types";

  let props: { time?: string; containerId?: string | null; addTo?: string | null } = $props();
  // Read once on purpose: this sheet is created fresh every time it opens.
  const { time: initialTime, containerId = null, addTo = null } = untrack(() => ({ ...props }));

  // Bottles go to the selected child if they track feeds, otherwise the first child who does.
  const feeders = appState.children.filter((c) => c.trackFeeds);
  let childId = $state(
    appState.selectedChild?.trackFeeds ? appState.selectedChild.id : (feeders[0]?.id ?? appState.selectedChildId),
  );
  let child = $derived(appState.children.find((c) => c.id === childId) ?? null);

  let time = $state(initialTime ?? nowIso());
  let saving = $state(false);

  const windows = appState.settings;
  let bags = $derived(storedBags(appState.containers, windows));
  let fresh = $derived(bags.filter((b) => b.location === "fridge" && !isExpired(b, windows, clock.now)));
  let others = $derived(bags.filter((b) => !fresh.includes(b)));

  const lastBottle = (type: "pumped" | "formula") =>
    Object.values(appState.feedsByChild)
      .flat()
      .filter((f) => f.kind === "bottle" && f.milkType === type)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .at(-1)?.amountOz ?? null;
  const lastPumped = lastBottle("pumped");
  const lastFormula = lastBottle("formula");

  // The soonest-to-expire fridge bag is suggested, but nothing is logged until the button below is tapped.
  const start = untrack(() => {
    const bag = bags.find((b) => b.id === containerId) ?? fresh[0] ?? null;
    return {
      hasMilk: bags.length > 0,
      bag,
      showOthers: bag !== null && !fresh.includes(bag),
      amount: bag ? Math.min(bag.amountOz, lastPumped ?? bag.amountOz) : 0,
    };
  });

  let milk = $state<"pumped" | "formula">(start.hasMilk ? "pumped" : "formula");
  let selectedId = $state<string | null>(start.bag?.id ?? null);
  let showOthers = $state(start.showOthers);
  let selected = $derived(bags.find((b) => b.id === selectedId) ?? null);

  let pumpedAmount = $state(start.amount);
  let formulaAmount = $state(lastFormula ?? 3);

  function pick(bag: MilkContainer) {
    selectedId = bag.id;
    pumpedAmount = Math.min(bag.amountOz, lastPumped ?? bag.amountOz);
  }

  let leftover = $derived(selected ? Math.round((selected.amountOz - pumpedAmount) * 100) / 100 : 0);
  let selectedExpired = $derived(selected ? isExpired(selected, windows, clock.now) : false);

  let othersText = $derived.by(() => {
    const expired = others.filter((b) => isExpired(b, windows, clock.now)).length;
    const frozen = others.filter((b) => b.location === "freezer" && !isExpired(b, windows, clock.now)).length;
    const parts: string[] = [];
    if (expired) parts.push(`${expired} expired`);
    if (frozen) parts.push(`${frozen} in freezer`);
    return parts.join(" · ");
  });

  function bagWhat(bag: MilkContainer): string {
    const when = dayKey(new Date(bag.pumpedAt)) === dayKey(clock.now) ? "today" : formatShortDate(bag.pumpedAt);
    return `${oz(bag.amountOz)} · ${when}`;
  }

  async function save() {
    if (!child || saving) return;
    if (milk === "pumped" && !selected) return;
    saving = true;
    // Worded before saving: a bag that this bottle finishes drops out of the list once it is saved.
    const what = milk === "pumped" && selected ? `${oz(pumpedAmount)} from #${selected.number}` : `${oz(formulaAmount)} of formula`;
    const feed =
      milk === "pumped" && selected
        ? await addBottle(child.id, appState.deviceCaregiverId, time, "pumped", pumpedAmount, selected.id)
        : await addBottle(child.id, appState.deviceCaregiverId, time, "formula", formulaAmount, null);
    await appState.changed(child.id);
    // Logged from Today (not added to a past day): the feed card offers Edit and Undo for a moment.
    if (!addTo) {
      ui.savedFeed = { id: feed.id, childId: child.id, text: `Saved a bottle · ${what} · ${formatTime(time)}`, at: Date.now() };
    }
    ui.close();
  }
</script>

{#snippet bagRow(bag: MilkContainer)}
  {@const label = bagLabel(bag, windows, clock.now)}
  <button class="bag" role="radio" aria-checked={selectedId === bag.id} onclick={() => pick(bag)}>
    <span class="radio"></span>
    <span class="num serif">#{bag.number}</span>
    <span class="what">{bagWhat(bag)}</span>
    <span class="tag {label.tone}">{label.text}</span>
  </button>
{/snippet}

<Sheet onClose={() => ui.close()}>
  {#if addTo}
    <!-- Reached from the "Add to…" sheet: the same heading and row of kinds, so any other kind is one tap back. -->
    <div class="serif addhead">Add to {addTo === dayKey() ? "today" : formatDayTitle(addTo)}</div>
    <KindChips kind="bottle" onPick={(k) => k !== "bottle" && ui.open({ type: "add", kind: k, dateKey: addTo })} />
  {/if}
  <div class="stitle">
    <div class="badge feed"><Icon name="bottle" /></div>
    <div class="serif name">Bottle{child ? ` for ${child.name}` : ""}</div>
    <TimeChip value={time} label="Time of the bottle" onChange={(v) => (time = v)} />
  </div>

  {#if feeders.length > 1}
    <div class="kids who">
      {#each feeders as c (c.id)}
        <button class="kid" class:on={c.id === childId} onclick={() => (childId = c.id)}>{c.name}</button>
      {/each}
    </div>
  {/if}

  <div class="seg">
    <button aria-pressed={milk === "pumped"} onclick={() => (milk = "pumped")}>Pumped milk</button>
    <button aria-pressed={milk === "formula"} onclick={() => (milk = "formula")}>Formula</button>
  </div>

  {#if milk === "pumped"}
    {#if bags.length === 0}
      <p class="hint none">No pumped milk in the stash. Log a pump from the Milk tab first.</p>
    {:else}
      <div class="lab">Which bag?</div>
      <div role="radiogroup" aria-label="Bag">
        {#each fresh as bag (bag.id)}{@render bagRow(bag)}{/each}
        {#if others.length > 0}
          {#if showOthers}
            {#each others as bag (bag.id)}{@render bagRow(bag)}{/each}
          {:else}
            <button class="more" onclick={() => (showOthers = true)}><span>{othersText}</span><Icon name="right" /></button>
          {/if}
        {/if}
      </div>

      {#if selected}
        <div class="lab">Amount drunk</div>
        <Stepper
          label="amount"
          value={pumpedAmount}
          step={0.5}
          min={0.5}
          max={selected.amountOz}
          text={oz(pumpedAmount)}
          sub="of {oz(selected.amountOz)} in #{selected.number}"
          onChange={(v) => (pumpedAmount = v)}
        />
        {#if selectedExpired}
          <p class="hint expired">#{selected.number} has expired.</p>
        {:else if leftover > 0}
          <p class="hint">
            {oz(leftover)} goes {selected.location === "freezer" ? "in" : "back in"} the fridge. Use within
            {windows.openedHours} hour{windows.openedHours === 1 ? "" : "s"}.
          </p>
        {:else}
          <p class="hint">This finishes #{selected.number}.</p>
        {/if}
      {/if}
    {/if}
  {:else}
    <div class="lab">Amount drunk</div>
    <Stepper
      label="amount"
      value={formulaAmount}
      step={0.5}
      min={0.5}
      max={16}
      text={oz(formulaAmount)}
      sub={lastFormula !== null && formulaAmount === lastFormula ? "same as last time" : ""}
      onChange={(v) => (formulaAmount = v)}
    />
    <p class="hint">Formula doesn't change the milk stash.</p>
  {/if}

  <div class="row feed">
    <button class="btn plain fixed" onclick={() => ui.close()}>Cancel</button>
    {#if milk === "pumped"}
      <button class="btn solid" disabled={!selected || saving} onclick={save}>
        {selected ? `Log ${oz(pumpedAmount)} from #${selected.number}${selectedExpired ? ", expired" : ""}` : "Choose a bag"}
      </button>
    {:else}
      <button class="btn solid" disabled={saving} onclick={save}>Log {oz(formulaAmount)} of formula</button>
    {/if}
  </div>
</Sheet>

<style>
  .addhead {
    font-size: 22px;
    margin-bottom: 14px;
  }
  .addhead ~ .stitle {
    margin-top: 12px;
  }
  .stitle {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 14px;
  }
  .stitle .badge {
    background: var(--t);
  }
  /* The name keeps its full width; when a date is shown too, the time fields drop to the next line. */
  .name {
    font-size: 22px;
    flex: 1 1 auto;
    min-width: 0;
  }
  .stitle :global(.when) {
    margin-left: auto;
  }
  .who {
    margin: 0 0 12px;
  }
  .bag {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 52px;
    border-radius: 16px;
    background: var(--bg);
    padding: 0 12px;
    margin-bottom: 6px;
    font-size: 16px;
  }
  .bag[aria-checked="true"] {
    background: var(--feed-t);
    box-shadow: inset 0 0 0 2px var(--feed-d);
  }
  .radio {
    width: 20px;
    height: 20px;
    border-radius: 10px;
    border: 2px solid var(--track);
    flex: none;
  }
  .bag[aria-checked="true"] .radio {
    border-color: var(--feed-d);
    background: radial-gradient(var(--feed-d) 0 4.5px, transparent 5px);
  }
  .num {
    font-size: 20px;
    color: var(--milk-d);
    width: 46px;
    flex: none;
  }
  .what {
    flex: 1;
    white-space: nowrap;
  }
  .more {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    height: 44px;
    padding: 0 12px;
    font-size: 15px;
    color: var(--muted);
  }
  .hint {
    margin: 12px 0 0;
  }
  .hint.expired {
    color: var(--exp-t);
  }
  .none {
    margin: 16px 0 4px;
  }
  .row {
    margin-top: 16px;
  }
</style>
