<script lang="ts">
  import Icon from "./Icon.svelte";
  import Sheet from "./Sheet.svelte";
  import Stepper from "./Stepper.svelte";
  import AddChild from "./AddChild.svelte";
  import HuckleberryImport from "./HuckleberryImport.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import {
    updateChild,
    setChildHidden,
    listChildren,
    createCaregiver,
    updateCaregiver,
    findCaregiverByName,
    removeCaregiver,
    setDeviceCaregiverId,
    updateFamilySettings,
    MAX_CAREGIVERS,
    MAX_CHILDREN,
  } from "./db";
  import { exportCsv, exportJson, importJson, lastBackupAt } from "./exportData";
  import { ageWakeWindow, wakeWindowRangeText } from "./wakeWindow";
  import { syncConfigured } from "./supabaseClient";
  import { syncState } from "./syncState.svelte";
  import {
    createFamilyAndGetSetupCode,
    joinFamilyWithSetupCode,
    mintAdditionalSetupCode,
    hasJoinedFamily,
    leaveFamily,
    fullSync,
    requestSync,
    startAutoSync,
  } from "./sync";
  import { formatDuration, formatShortDate, formatTime } from "./format";
  import { dayKey } from "./days";
  import type { Child } from "./types";

  let { onBack }: { onBack: () => void } = $props();

  let child = $derived(appState.selectedChild);

  // --- Children ---

  let showAddChild = $state(false);
  let hiddenChildren = $state<Child[]>([]);

  async function refreshHidden() {
    hiddenChildren = (await listChildren(true)).filter((c) => c.hidden);
  }
  refreshHidden();

  async function patchChild(patch: Parameters<typeof updateChild>[1]) {
    if (!child) return;
    await updateChild(child.id, patch);
    await appState.loadChildren();
    requestSync();
  }

  // Wake window reminder: the range shown is the usual one for the child's age unless set by hand.
  let wwUsual = $derived(child ? ageWakeWindow(child.dateOfBirth, new Date()) : null);
  let wwCustom = $derived(child != null && child.wakeWindowMin != null && child.wakeWindowMax != null);
  let ww = $derived(
    wwCustom && child ? { min: child.wakeWindowMin as number, max: child.wakeWindowMax as number } : wwUsual,
  );
  const wwMinutes = (m: number) => (m < 120 ? `${m} min` : formatDuration(m));

  function textField(field: "name" | "dateOfBirth" | "typicalBedtime" | "typicalWakeTime") {
    return (e: Event) => {
      const value = (e.target as HTMLInputElement).value.trim();
      if (value) patchChild({ [field]: value });
    };
  }

  async function hideChild() {
    if (!child) return;
    if (!confirm(`Hide ${child.name}? Everything logged is kept, and they can be shown again any time.`)) return;
    await setChildHidden(child.id, true);
    await appState.loadChildren();
    await refreshHidden();
    requestSync();
  }

  async function unhideChild(id: string) {
    await setChildHidden(id, false);
    await appState.loadChildren();
    await refreshHidden();
    requestSync();
  }

  // --- Milk storage ---

  async function patchMilk(patch: Parameters<typeof updateFamilySettings>[0]) {
    await updateFamilySettings(patch);
    await appState.loadMilk();
    requestSync();
  }

  // --- Backup ---

  let backupAt = $state(lastBackupAt());
  let importError = $state("");
  let importSummary = $state("");
  let showHuckleberry = $state(false);

  let backupText = $derived.by(() => {
    if (backupAt === null) return "Never backed up";
    const d = new Date(backupAt);
    return `Last backup ${dayKey(d) === dayKey(clock.now) ? `today, ${formatTime(d)}` : formatShortDate(d)}`;
  });

  async function backup() {
    await exportJson();
    backupAt = lastBackupAt();
  }

  async function onImportFile(e: Event) {
    importError = "";
    importSummary = "";
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const result = await importJson(await file.text());
      await appState.reloadAll();
      requestSync();
      importSummary = `Restored: ${result.added} added, ${result.updated} updated, ${result.unchanged} already up to date.`;
    } catch (err: any) {
      importError = err?.message ?? "That file couldn't be read. Is it a SweetSpot backup?";
    }
    input.value = "";
  }

  // --- Caregivers ---

  let newCaregiverName = $state("");
  let renamingId = $state<string | null>(null);
  let renameValue = $state("");

  let caregiverError = $state("");

  async function addCaregiver() {
    if (!newCaregiverName.trim()) return;
    const taken = await findCaregiverByName(newCaregiverName);
    if (taken) return void (caregiverError = `There is already a caregiver called ${taken.firstName}.`);
    caregiverError = "";
    await createCaregiver(newCaregiverName.trim());
    newCaregiverName = "";
    await appState.loadCaregivers();
    requestSync();
  }

  function switchTo(id: string) {
    setDeviceCaregiverId(id);
    appState.deviceCaregiverId = id;
  }

  async function saveRename() {
    if (!renamingId || !renameValue.trim()) return;
    try {
      await updateCaregiver(renamingId, { firstName: renameValue.trim() });
    } catch (e: any) {
      return void (caregiverError = e?.message ?? "That name can't be used.");
    }
    caregiverError = "";
    renamingId = null;
    await appState.loadCaregivers();
    requestSync();
  }

  async function deleteCaregiver(id: string, name: string) {
    if (!confirm(`Remove ${name}? Their past entries stay.`)) return;
    await removeCaregiver(id);
    await appState.loadCaregivers();
    requestSync();
  }

  // --- Sync ---

  let syncBusy = $state(false);
  let syncError = $state("");
  let generatedCode = $state("");
  let joinCode = $state("");
  let joined = $state(hasJoinedFamily());

  let lastSyncText = $derived.by(() => {
    if (syncState.syncing) return "Syncing now";
    if (syncState.lastOkAt === null) return "Not synced yet";
    const d = new Date(syncState.lastOkAt);
    return `Last synced ${dayKey(d) === dayKey(clock.now) ? formatTime(d) : formatShortDate(d)}`;
  });

  async function run(task: () => Promise<void>, fallback: string) {
    syncError = "";
    syncBusy = true;
    try {
      await task();
    } catch (e: any) {
      syncError = e?.message ?? fallback;
    }
    syncBusy = false;
  }

  const createSync = () =>
    run(async () => {
      generatedCode = await createFamilyAndGetSetupCode();
      joined = true;
      startAutoSync();
    }, "Couldn't create a sync code.");

  const joinSync = () =>
    run(async () => {
      await joinFamilyWithSetupCode(joinCode);
      joined = true;
      await fullSync();
      await appState.reloadAll();
      startAutoSync();
    }, "That code is invalid or has expired.");

  const anotherCode = () =>
    run(async () => {
      generatedCode = await mintAdditionalSetupCode();
    }, "Couldn't create a new code.");

  const syncNow = () => run(() => fullSync(), "Sync failed.");

  function disconnectSync() {
    if (!confirm("Stop syncing this device? Its entries stay, but it will no longer share with other devices.")) return;
    leaveFamily();
    joined = false;
    generatedCode = "";
  }
</script>

<div class="screen no-tabs">
  <div class="head">
    <button class="ibtn" aria-label="Back" onclick={onBack}><Icon name="left" /></button>
    <h1 class="serif">Settings</h1>
  </div>

  <div class="kids">
    {#each appState.children as c (c.id)}
      <button class="kid" class:on={c.id === appState.selectedChildId} onclick={() => appState.selectChild(c.id)}>{c.name}</button>
    {/each}
    {#if appState.children.length < MAX_CHILDREN}
      <button class="kid add" onclick={() => (showAddChild = true)}>Add a child</button>
    {/if}
  </div>

  {#if child}
    {#key child.id}
      <div class="list">
        <label class="set">Name <input type="text" value={child.name} onchange={textField("name")} /></label>
        <label class="set">
          Born <input type="date" value={child.dateOfBirth} max={dayKey()} onchange={textField("dateOfBirth")} />
        </label>
        <label class="set">
          Typical bedtime <input type="time" value={child.typicalBedtime} onchange={textField("typicalBedtime")} />
        </label>
        <label class="set">
          Typical wake-up <input type="time" value={child.typicalWakeTime} onchange={textField("typicalWakeTime")} />
        </label>
        <div class="set">
          <div>Naps on a typical day</div>
          <Stepper mini label="naps" value={child.typicalNapCount} max={4} text={String(child.typicalNapCount)} onChange={(v) => patchChild({ typicalNapCount: v })} />
        </div>
        <div class="set">
          <div>Sleep predictions<small>Sleepy time and wake-up estimates. Sleeps are still logged while this is off.</small></div>
          <button class="sw" role="switch" aria-label="Sleep predictions" aria-checked={child.predictionsEnabled} onclick={() => patchChild({ predictionsEnabled: !child.predictionsEnabled })}></button>
        </div>
        {#if ww && wwUsual}
          <div class="set">
            <div>
              Wake window reminder<small
                >{child.predictionsEnabled
                  ? "A line on the sleep card. Only shown while sleep predictions are off."
                  : "A line on the sleep card with the usual time awake at this age."}</small
              >
            </div>
            <button
              class="sw"
              role="switch"
              aria-label="Wake window reminder"
              aria-checked={child.wakeWindowReminder !== false}
              onclick={() => patchChild({ wakeWindowReminder: child.wakeWindowReminder === false })}
            ></button>
          </div>
          {#if child.wakeWindowReminder !== false}
            <div class="set">
              <div>Wake window, from</div>
              <Stepper
                mini
                label="shortest wake window"
                value={ww.min}
                step={5}
                min={15}
                max={ww.max}
                text={wwMinutes(ww.min)}
                onChange={(v) => patchChild({ wakeWindowMin: v, wakeWindowMax: ww.max })}
              />
            </div>
            <div class="set">
              <div>
                Wake window, to<small
                  >{wwCustom ? "Set by you. It stays as set as the child grows." : "The usual for this age. It moves up with age."}</small
                >
              </div>
              <Stepper
                mini
                label="longest wake window"
                value={ww.max}
                step={5}
                min={ww.min}
                max={480}
                text={wwMinutes(ww.max)}
                onChange={(v) => patchChild({ wakeWindowMin: ww.min, wakeWindowMax: v })}
              />
            </div>
            {#if wwCustom}
              <button class="set quiet" onclick={() => patchChild({ wakeWindowMin: null, wakeWindowMax: null })}>
                Use the usual for this age ({wakeWindowRangeText(wwUsual)})
              </button>
            {/if}
          {/if}
        {/if}
        <div class="set">
          <div>Track feeds<small>Shows the feed card and feeds in History.</small></div>
          <button class="sw" role="switch" aria-label="Track feeds" aria-checked={child.trackFeeds} onclick={() => patchChild({ trackFeeds: !child.trackFeeds })}></button>
        </div>
        <div class="set">
          <div>Track diapers<small>Shows the diaper card and diapers in History.</small></div>
          <button class="sw" role="switch" aria-label="Track diapers" aria-checked={child.trackDiapers} onclick={() => patchChild({ trackDiapers: !child.trackDiapers })}></button>
        </div>
        <button class="set quiet" onclick={hideChild}>Hide {child.name}</button>
      </div>
    {/key}
  {/if}

  {#if hiddenChildren.length > 0}
    <div class="sec"><h2 class="serif">Hidden children</h2></div>
    <div class="list">
      {#each hiddenChildren as c (c.id)}
        <div class="set"><div>{c.name}</div><button class="btn plain sm" onclick={() => unhideChild(c.id)}>Show again</button></div>
      {/each}
    </div>
  {/if}

  <div class="sec"><h2 class="serif">Milk storage</h2><span>How long milk keeps</span></div>
  <div class="list">
    <div class="set">
      <div>In the fridge</div>
      <Stepper mini label="fridge days" value={appState.settings.fridgeDays} min={1} max={8} text="{appState.settings.fridgeDays} days" onChange={(v) => patchMilk({ fridgeDays: v })} />
    </div>
    <div class="set">
      <div>In the freezer</div>
      <Stepper mini label="freezer months" value={appState.settings.freezerMonths} min={1} max={12} text="{appState.settings.freezerMonths} mo" onChange={(v) => patchMilk({ freezerMonths: v })} />
    </div>
    <div class="set">
      <div>Once opened</div>
      <Stepper mini label="opened hours" value={appState.settings.openedHours} min={1} max={4} text="{appState.settings.openedHours} hr" onChange={(v) => patchMilk({ openedHours: v })} />
    </div>
  </div>

  <div class="sec"><h2 class="serif">Backup</h2><span>{backupText}</span></div>
  <div class="row first">
    <button class="btn" onclick={backup}>Export</button>
    <label class="btn filebtn">
      Import
      <input type="file" accept="application/json,.json" onchange={onImportFile} />
    </label>
  </div>
  <p class="hint">Export saves everything to one file. Import adds a backup back in and never deletes anything.</p>
  {#if importSummary}<p class="hint" role="status">{importSummary}</p>{/if}
  {#if importError}<p class="error" role="alert">{importError}</p>{/if}
  <div class="links">
    <button class="link" onclick={exportCsv}>Export a spreadsheet (CSV)</button>
    <button class="link" onclick={() => (showHuckleberry = true)}>Import from Huckleberry</button>
  </div>

  <div class="sec"><h2 class="serif">Caregivers</h2><span>{appState.caregivers.length} {appState.caregivers.length === 1 ? "person" : "people"}</span></div>
  <div class="list">
    {#each appState.caregivers as c (c.id)}
      {#if renamingId === c.id}
        <div class="set">
          <input class="grow" type="text" aria-label="Name" bind:value={renameValue} />
          <button class="btn plain sm" onclick={saveRename}>Save</button>
        </div>
      {:else}
        <div class="set">
          <div>{c.firstName}{#if c.id === appState.deviceCaregiverId}<small>This device</small>{/if}</div>
          <div class="acts">
            {#if c.id !== appState.deviceCaregiverId}
              <button class="btn plain sm" onclick={() => switchTo(c.id)}>Use</button>
            {/if}
            <button class="btn plain sm" onclick={() => { renamingId = c.id; renameValue = c.firstName; }}>Rename</button>
            {#if c.id !== appState.deviceCaregiverId}
              <button class="ibtn s" aria-label="Remove {c.firstName}" onclick={() => deleteCaregiver(c.id, c.firstName)}><Icon name="close" /></button>
            {/if}
          </div>
        </div>
      {/if}
    {/each}
    {#if appState.caregivers.length < MAX_CAREGIVERS}
      <div class="set">
        <input class="grow" type="text" placeholder="Add a caregiver" aria-label="New caregiver's first name" bind:value={newCaregiverName} />
        <button class="btn plain sm" disabled={!newCaregiverName.trim()} onclick={addCaregiver}>Add</button>
      </div>
    {/if}
  </div>
  {#if caregiverError}<p class="error" role="alert">{caregiverError}</p>{/if}

  <div class="sec"><h2 class="serif">Sync</h2>{#if joined}<span>{lastSyncText}</span>{/if}</div>
  {#if !syncConfigured}
    <p class="hint">Sync isn't set up in this build. Everything is kept on this device.</p>
  {:else if joined}
    {#if syncState.needsDbUpdate}
      <div class="banner" role="status">
        <span class="bang">!</span>
        <div class="x">The cloud database needs an update<small>Feeds, diapers and milk are waiting on this device until it is run.</small></div>
      </div>
    {/if}
    {#if generatedCode}
      <div class="code">
        <div class="serif">{generatedCode}</div>
        <p class="hint">Enter this on the other device: on its first screen, or under Settings, Sync. It works once and expires in 30 minutes.</p>
      </div>
    {/if}
    <div class="row first">
      <button class="btn" disabled={syncBusy || syncState.syncing} onclick={syncNow}>Sync now</button>
      <button class="btn" disabled={syncBusy} onclick={anotherCode}>Add a device</button>
    </div>
    <div class="links"><button class="link" onclick={disconnectSync}>Stop syncing this device</button></div>
  {:else}
    <div class="row first"><button class="btn" disabled={syncBusy} onclick={createSync}>Create a sync code</button></div>
    <div class="join">
      <input type="text" placeholder="XXXX-XXXX" aria-label="Sync code from the other device" autocapitalize="characters" bind:value={joinCode} />
      <button class="btn plain sm" disabled={syncBusy || !joinCode.trim()} onclick={joinSync}>Join</button>
    </div>
    <p class="hint">Create a code on the first device, then join with it on the second.</p>
  {/if}
  {#if syncError}<p class="error" role="alert">{syncError}</p>{/if}
</div>

{#if showAddChild}
  <Sheet onClose={() => (showAddChild = false)}>
    <AddChild embedded onDone={() => (showAddChild = false)} />
  </Sheet>
{/if}
{#if showHuckleberry}
  <HuckleberryImport onDone={() => (showHuckleberry = false)} />
{/if}

<style>
  .head {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 40px;
  }
  .head h1 {
    font-size: 22px;
    font-weight: 560;
  }
  h2 {
    font-weight: 560;
  }
  .kid.add {
    margin-left: auto;
  }
  label.set {
    flex-direction: row;
    color: var(--ink);
    font-size: 16px;
  }
  .set.quiet {
    color: var(--muted);
    font-size: 15px;
    justify-content: flex-start;
  }
  .row.first {
    margin-top: 0;
  }
  .filebtn {
    position: relative;
    color: var(--ink);
    flex-direction: row;
    cursor: pointer;
  }
  .filebtn input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 18px;
    margin: 12px 2px 0;
  }
  .acts {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .set input.grow {
    flex: 1;
    min-width: 0;
    max-width: none;
    text-align: left;
    color: var(--ink);
    background: var(--bg);
    padding: 9px 12px;
  }
  .code {
    background: var(--card);
    border-radius: 20px;
    padding: 16px;
    margin-bottom: 10px;
    text-align: center;
  }
  .code .serif {
    font-size: 30px;
    letter-spacing: 0.04em;
  }
  .join {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 10px;
  }
  .join input {
    background: var(--card);
    letter-spacing: 0.06em;
  }
  .error {
    margin-top: 10px;
  }
</style>
