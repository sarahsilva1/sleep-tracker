<script lang="ts">
  import { createChild } from "./db";
  import { appState } from "./appState.svelte";
  import { requestSync } from "./sync";
  import JoinFamily from "./JoinFamily.svelte";

  /** `embedded` when shown inside a sheet rather than as the first-run screen. */
  let { onDone, embedded = false }: { onDone: () => void; embedded?: boolean } = $props();

  let name = $state("");
  let dob = $state("");
  let saving = $state(false);

  async function save() {
    if (!name.trim() || !dob) return;
    saving = true;
    const child = await createChild(name.trim(), dob);
    await appState.loadChildren();
    appState.selectChild(child.id);
    requestSync();
    saving = false;
    onDone();
  }
</script>

<div class={embedded ? "form" : "screen no-tabs form first"}>
  <h1 class="serif {embedded ? 'h' : 'title'}">{embedded ? "Add a child" : "Welcome"}</h1>
  {#if !embedded}
    <p class="muted">Add a child to start tracking. You can add more later in Settings.</p>
  {/if}
  <label>
    Name
    <input type="text" bind:value={name} placeholder="First name" autocomplete="off" />
  </label>
  <label>
    Date of birth
    <input type="date" bind:value={dob} max={new Date().toISOString().slice(0, 10)} />
  </label>
  <div class="row">
    {#if embedded}<button class="btn plain fixed" onclick={onDone}>Cancel</button>{/if}
    <button class="btn solid" disabled={!name.trim() || !dob || saving} onclick={save}>
      {saving ? "Saving…" : embedded ? "Add child" : "Start tracking"}
    </button>
  </div>
  {#if !embedded}<JoinFamily />{/if}
</div>

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .first {
    justify-content: center;
    padding-top: 0;
  }
  .first input {
    background: var(--card);
  }
  .h {
    font-size: 22px;
    font-weight: 560;
  }
  .row {
    margin-top: 4px;
  }
</style>
