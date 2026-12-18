<script lang="ts">
  import { onMount } from "svelte";
  import { appState } from "./lib/appState.svelte";
  import { clock } from "./lib/clock.svelte";
  import { ui } from "./lib/ui.svelte";
  import { startAutoSync, onSyncApplied, requestSync } from "./lib/sync";
  import { requestPersistentStorage, removeExactDuplicates } from "./lib/db";
  import { milkNeedsAttention } from "./lib/milk";
  import CaregiverPicker from "./lib/CaregiverPicker.svelte";
  import AddChild from "./lib/AddChild.svelte";
  import Today from "./lib/Today.svelte";
  import History from "./lib/History.svelte";
  import Milk from "./lib/Milk.svelte";
  import Trends from "./lib/Trends.svelte";
  import Settings from "./lib/Settings.svelte";
  import TabBar, { type Tab } from "./lib/TabBar.svelte";
  import EntrySheet from "./lib/EntrySheet.svelte";
  import BottleSheet from "./lib/BottleSheet.svelte";
  import BagSheet from "./lib/BagSheet.svelte";
  import SettlingTipsSheet from "./lib/SettlingTipsSheet.svelte";
  import PumpSheet from "./lib/PumpSheet.svelte";
  import PumpSavedSheet from "./lib/PumpSavedSheet.svelte";
  import { dayKey } from "./lib/days";

  let tab = $state<Tab>("today");
  let showSettings = $state(false);
  let loaded = $state(false);
  // Bumped to send History back to the week view when its tab is tapped again.
  let historyVisit = $state(0);

  let milkAlert = $derived(milkNeedsAttention(appState.containers, appState.settings, clock.now));

  onMount(async () => {
    // Clear out any exact copies left by an earlier double import, and tell the other devices.
    if ((await removeExactDuplicates()) > 0) requestSync();
    await appState.reloadAll();
    loaded = true;
    onSyncApplied(() => appState.reloadAll());
    startAutoSync();
    requestPersistentStorage();
  });

  function selectTab(next: Tab) {
    if (next === "history") historyVisit++;
    tab = next;
    window.scrollTo(0, 0);
  }

  async function undoDelete() {
    const d = ui.deleted;
    if (!d) return;
    ui.deleted = null;
    await d.restore();
  }
</script>

{#if !loaded}
  <div class="loading"></div>
{:else if !appState.deviceCaregiverId}
  <CaregiverPicker />
{:else if appState.children.length === 0}
  <AddChild onDone={() => {}} />
{:else if showSettings}
  <Settings onBack={() => (showSettings = false)} />
{:else}
  {#if tab === "today"}
    <Today onOpenSettings={() => (showSettings = true)} />
  {:else if tab === "history"}
    {#key historyVisit}<History />{/key}
  {:else if tab === "milk"}
    <Milk />
  {:else}
    <Trends />
  {/if}

  {#if ui.deleted}
    <div class="toast" role="status">
      <span>{ui.deleted.label}</span>
      <button class="nchip end" onclick={undoDelete}>Undo</button>
    </div>
  {/if}

  <TabBar {tab} onSelect={selectTab} {milkAlert} />
{/if}

{#if ui.sheet}
  {@const sheet = ui.sheet}
  {#key sheet}
    {#if sheet.type === "add"}
      <EntrySheet kind={sheet.kind} dateKey={sheet.dateKey} only={sheet.only ?? false} />
    {:else if sheet.type === "editSleep"}
      <EntrySheet kind="sleep" dateKey={dayKey(new Date(sheet.session.startTime))} session={sheet.session} />
    {:else if sheet.type === "editFeed"}
      <EntrySheet kind={sheet.feed.kind} dateKey={dayKey(new Date(sheet.feed.startTime))} feed={sheet.feed} />
    {:else if sheet.type === "editDiaper"}
      <EntrySheet kind="diaper" dateKey={dayKey(new Date(sheet.diaper.time))} diaper={sheet.diaper} focusNote={sheet.focusNote} />
    {:else if sheet.type === "bottle"}
      <BottleSheet time={sheet.time} containerId={sheet.containerId ?? null} addTo={sheet.addTo ?? null} />
    {:else if sheet.type === "pump"}
      <PumpSheet />
    {:else if sheet.type === "settlingTips"}
      <SettlingTipsSheet childId={sheet.childId} />
    {:else if sheet.type === "editBag"}
      <BagSheet containerId={sheet.containerId} />
    {:else if sheet.type === "pumpSaved"}
      <PumpSavedSheet pumpId={sheet.pumpId} />
    {/if}
  {/key}
{/if}

<style>
  .loading {
    min-height: 100vh;
  }
  .toast {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(var(--tabbar-h) + env(safe-area-inset-bottom) + 10px);
    width: calc(100% - 32px);
    max-width: 448px;
    z-index: 15;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: var(--ink);
    color: var(--bg);
    border-radius: 18px;
    padding: 8px 8px 8px 16px;
    font-size: 15px;
    font-weight: 600;
    box-shadow: 0 8px 24px -8px rgba(40, 30, 20, 0.45);
  }
  .toast .nchip {
    margin: 0;
    background: var(--bg);
    color: var(--ink);
  }
</style>
