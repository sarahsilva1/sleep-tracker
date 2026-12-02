<script lang="ts">
  import Sheet from "./Sheet.svelte";
  import { appState } from "./appState.svelte";
  import { requestSync } from "./sync";
  import { importHuckleberryCsv, type HuckleberryImportResult } from "./huckleberryImport";

  let { onDone }: { onDone: () => void } = $props();

  const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  let childId = $state(appState.children[0]?.id ?? "");
  let timeZone = $state(deviceTimeZone);
  let fileText = $state<string | null>(null);
  let fileName = $state("");
  let running = $state(false);
  let error = $state("");
  let result = $state<HuckleberryImportResult | null>(null);

  const zones: string[] =
    typeof (Intl as any).supportedValuesOf === "function"
      ? (Intl as any).supportedValuesOf("timeZone")
      : [deviceTimeZone];

  async function onFileChange(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    fileName = file.name;
    fileText = await file.text();
  }

  async function run() {
    if (!fileText || !childId) return;
    running = true;
    error = "";
    try {
      result = await importHuckleberryCsv(fileText, { childId, timeZone });
      await appState.loadChildren();
      requestSync();
    } catch (e: any) {
      error = e?.message ?? "Import failed.";
    }
    running = false;
  }
</script>

<Sheet onClose={onDone}>
  <div class="form">
    <h2 class="serif h">Import from Huckleberry</h2>
    <p class="muted small">
      Brings in sleeps, feeds and diapers from a Huckleberry CSV export. Run it once per child: the file covers a
      single child, so there's no way to tell them apart automatically. Running the same file again is safe; anything
      already here is skipped.
    </p>

    {#if result}
      <p>
        Imported {result.sleepsImported + result.feedsImported + result.diapersImported} of {result.totalRows} rows.
      </p>
      <ul class="muted small">
        <li>{result.sleepsImported} sleeps, {result.feedsImported} feeds, {result.diapersImported} diapers added</li>
        {#if result.alreadyImported > 0}<li>{result.alreadyImported} already here, skipped</li>{/if}
        {#if result.overlapsSkipped > 0}
          <li>{result.overlapsSkipped} overlapping sleeps skipped (add them by hand if needed)</li>
        {/if}
        {#if result.unreadable > 0}
          <li>{result.unreadable} rows skipped: no usable time, or a dry or undescribed diaper</li>
        {/if}
        {#each Object.entries(result.otherKinds) as [kind, count] (kind)}
          <li>{count} {kind} row{count === 1 ? "" : "s"} not imported{kind.toLowerCase() === "pump" ? " (they would fill the milk stash with old bags)" : ""}</li>
        {/each}
        {#if result.notesImported > 0}<li>{result.notesImported} day notes imported</li>{/if}
      </ul>
      <div class="row"><button class="btn solid" onclick={onDone}>Done</button></div>
    {:else}
      <label>
        Child
        <select bind:value={childId}>
          {#each appState.children as child (child.id)}
            <option value={child.id}>{child.name}</option>
          {/each}
        </select>
      </label>

      <label>
        Timezone the export was recorded in
        <select bind:value={timeZone}>
          {#each zones as zone (zone)}
            <option value={zone}>{zone}</option>
          {/each}
        </select>
      </label>

      <label>
        CSV file
        <input type="file" accept=".csv,text/csv" onchange={onFileChange} />
      </label>
      {#if fileName}<p class="muted small">Selected: {fileName}</p>{/if}

      {#if error}<p class="error" role="alert">{error}</p>{/if}

      <div class="row">
        <button class="btn plain fixed" onclick={onDone}>Cancel</button>
        <button class="btn solid" disabled={!fileText || !childId || running} onclick={run}>
          {running ? "Importing…" : "Import"}
        </button>
      </div>
    {/if}
  </div>
</Sheet>

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .h {
    font-size: 22px;
    font-weight: 560;
  }
  ul {
    margin: 0;
    padding-left: 18px;
  }
  .row {
    margin-top: 4px;
  }
</style>
