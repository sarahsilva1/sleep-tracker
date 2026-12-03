<script lang="ts">
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { SavedNote } from "./savedNote.svelte";
  import { logDiaper, setDiaperDeleted, db } from "./db";
  import { agoText, formatTime } from "./format";
  import type { Diaper } from "./types";

  let child = $derived(appState.selectedChild);
  let last = $derived(appState.selectedDiapers.at(-1) ?? null);
  let busy = $state(false);
  const note = new SavedNote<{ text: string; id: string }>();

  async function log(kind: Diaper["kind"]) {
    if (!child || busy) return;
    busy = true;
    const d = await logDiaper(child.id, kind, appState.deviceCaregiverId);
    note.show({ text: `Saved a ${kind} diaper at ${formatTime(d.time)}`, id: d.id });
    await appState.changed(child.id);
    busy = false;
  }

  async function undo() {
    if (!note.current || !child) return;
    await setDiaperDeleted(note.current.id, true);
    note.clear();
    await appState.changed(child.id);
  }

  async function edit(focusNote: boolean) {
    if (!note.current) return;
    const diaper = await db.diapers.get(note.current.id);
    if (diaper) ui.open({ type: "editDiaper", diaper, focusNote });
  }
</script>

{#if child}
  <section class="card diaper" aria-label="Diapers">
    <div class="chead">
      <div class="badge"><Icon name="diaper" /></div>
      <div class="ct">
        {#if last}
          <div class="ctitle serif">Changed {agoText(last.time, clock.now)}</div>
          <div class="cdetail">{last.kind === "wet" ? "Wet" : "Dirty"} · {formatTime(last.time)}</div>
        {:else}
          <div class="ctitle serif">No diapers logged yet</div>
        {/if}
      </div>
    </div>
    <div class="row">
      <button class="btn" disabled={busy} onclick={() => log("wet")}>Wet</button>
      <button class="btn" disabled={busy} onclick={() => log("dirty")}>Dirty</button>
    </div>
    {#if note.current}
      <div class="note" role="status">
        <div class="nt">{note.current.text}</div>
        <div class="nchips">
          <button class="nchip" onclick={() => edit(true)}>Add note</button>
          <button class="nchip" onclick={() => edit(false)}>Change time</button>
          <button class="nchip end" onclick={undo}>Undo</button>
        </div>
      </div>
    {/if}
  </section>
{/if}
