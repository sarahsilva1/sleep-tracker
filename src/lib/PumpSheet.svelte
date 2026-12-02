<script lang="ts">
  import Sheet from "./Sheet.svelte";
  import Icon from "./Icon.svelte";
  import TimeChip from "./TimeChip.svelte";
  import Stepper from "./Stepper.svelte";
  import { appState } from "./appState.svelte";
  import { ui } from "./ui.svelte";
  import { addPump, nowIso } from "./db";
  import { oz } from "./format";
  import type { MilkContainer } from "./types";

  // Start from the last pump's total: most sessions are about the same size.
  const lastPumpId = appState.containers.at(-1)?.pumpId;
  const lastTotal = appState.containers.filter((c) => c.pumpId === lastPumpId).reduce((sum, c) => sum + c.originalOz, 0);

  let time = $state(nowIso());
  let total = $state(lastTotal > 0 ? Math.round(lastTotal * 2) / 2 : 4);
  let bags = $state(1);
  let location = $state<MilkContainer["location"]>("fridge");
  let saving = $state(false);

  let each = $derived(Math.round((total / bags) * 100) / 100);

  async function save() {
    if (saving) return;
    saving = true;
    const created = await addPump(total, bags, location, appState.deviceCaregiverId, time);
    await appState.changed(null);
    ui.open({ type: "pumpSaved", pumpId: created[0].pumpId });
  }
</script>

<Sheet onClose={() => ui.close()}>
  <div class="stitle milk">
    <div class="badge"><Icon name="bag" /></div>
    <div class="serif name">Pump</div>
    <TimeChip value={time} label="Time of the pump" onChange={(v) => (time = v)} />
  </div>

  <div class="lab first">Amount</div>
  <Stepper label="amount" value={total} step={0.5} min={0.5} max={40} text={oz(total)} sub="in total" onChange={(v) => (total = v)} />

  <div class="lab">Bags</div>
  <Stepper
    label="bags"
    value={bags}
    min={1}
    max={8}
    text={String(bags)}
    sub={bags === 1 ? "each bag gets its own number" : `${oz(each)} in each, each with its own number`}
    onChange={(v) => (bags = v)}
  />

  <div class="lab">Store in</div>
  <div class="seg">
    <button aria-pressed={location === "fridge"} onclick={() => (location = "fridge")}>Fridge</button>
    <button aria-pressed={location === "freezer"} onclick={() => (location = "freezer")}>Freezer</button>
  </div>

  <div class="row milk">
    <button class="btn plain fixed" onclick={() => ui.close()}>Cancel</button>
    <button class="btn solid" disabled={saving} onclick={save}>Save pump</button>
  </div>
</Sheet>

<style>
  .stitle {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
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
  .row {
    margin-top: 18px;
  }
</style>
