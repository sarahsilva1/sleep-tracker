<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import Icon from "./Icon.svelte";
  import TimeChip from "./TimeChip.svelte";
  import Stepper from "./Stepper.svelte";
  import { appState } from "./appState.svelte";
  import { ui } from "./ui.svelte";
  import { updateContainer } from "./db";
  import { oz } from "./format";

  /** Corrects a stored bag: how much was pumped into it, and when. */
  let props: { containerId: string } = $props();
  // Read once on purpose: this sheet is created fresh every time it opens.
  const bag = untrack(() => appState.containers.find((c) => c.id === props.containerId) ?? null);

  // What has already been fed from this bag stays fed; only the pumped amount is corrected.
  const fed = bag ? Math.round((bag.originalOz - bag.amountOz) * 100) / 100 : 0;
  let amount = $state(bag?.originalOz ?? 0);
  let pumpedAt = $state(bag?.pumpedAt ?? new Date().toISOString());
  let left = $derived(Math.max(0, Math.round((amount - fed) * 100) / 100));
  // Which clock the storage time runs on depends on where the bag is and when it was frozen.
  const frozenLater = bag !== null && bag.frozenAt !== null && bag.frozenAt !== bag.pumpedAt;
  const timeHint = !bag
    ? ""
    : bag.frozenAt === null
      ? "Its time in the fridge is counted from when it was pumped."
      : frozenLater
        ? "Its time in the freezer is counted from when it was frozen, so this does not change it."
        : "Its time in the freezer is counted from this date.";
  let error = $state("");
  let saving = $state(false);

  async function save() {
    if (!bag || saving) return;
    if (new Date(pumpedAt).getTime() > Date.now()) return void (error = "That time is in the future.");
    saving = true;
    // A bag frozen straight away keeps that; one frozen later is never frozen before it was pumped.
    const frozenAt =
      bag.frozenAt === null ? null : bag.frozenAt === bag.pumpedAt || bag.frozenAt < pumpedAt ? pumpedAt : bag.frozenAt;
    await updateContainer(bag.id, { originalOz: amount, pumpedAt, frozenAt });
    await appState.changed(null);
    ui.close();
  }
</script>

<Sheet onClose={() => ui.close()}>
  {#if bag}
    <div class="stitle milk">
      <div class="badge"><Icon name="bag" /></div>
      <div class="serif name">Edit bag #{bag.number}</div>
    </div>

    <div class="lab first">{fed > 0 ? "Amount pumped into this bag" : "Amount in this bag"}</div>
    <Stepper
      label="amount"
      value={amount}
      step={0.5}
      min={fed + 0.5}
      max={40}
      text={oz(amount)}
      sub={fed > 0 ? `${oz(fed)} already fed · ${oz(left)} left` : ""}
      onChange={(v) => (amount = v)}
    />

    <div class="set pumped">
      <div>Pumped</div>
      <TimeChip value={pumpedAt} label="Pumped" withDate onChange={(v) => (pumpedAt = v)} />
    </div>
    <p class="hint">{timeHint}</p>

    {#if error}<p class="error" role="alert">{error}</p>{/if}

    <div class="row milk">
      <button class="btn plain fixed" onclick={() => ui.close()}>Cancel</button>
      <button class="btn solid" disabled={saving} onclick={save}>Save</button>
    </div>
  {/if}
</Sheet>

<style>
  .stitle {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 6px;
  }
  .stitle .badge {
    background: var(--t);
  }
  .name {
    font-size: 22px;
    flex: 1;
  }
  .lab.first {
    margin-top: 8px;
  }
  .pumped {
    margin-top: 14px;
  }
  .error {
    margin-top: 12px;
  }
  .row {
    margin-top: 18px;
  }
</style>
