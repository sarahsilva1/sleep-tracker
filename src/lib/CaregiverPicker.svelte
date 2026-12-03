<script lang="ts">
  import { appState } from "./appState.svelte";
  import { createCaregiver, setDeviceCaregiverId, MAX_CAREGIVERS } from "./db";
  import { requestSync } from "./sync";
  import JoinFamily from "./JoinFamily.svelte";

  let newName = $state("");
  let saving = $state(false);

  function choose(id: string) {
    setDeviceCaregiverId(id);
    appState.deviceCaregiverId = id;
  }

  async function addAndChoose() {
    if (!newName.trim() || saving) return;
    saving = true;
    const caregiver = await createCaregiver(newName.trim());
    await appState.loadCaregivers();
    requestSync();
    saving = false;
    choose(caregiver.id);
  }
</script>

<div class="screen no-tabs welcome">
  <h1 class="title serif">Who's this?</h1>
  <p class="muted">So entries show who logged them. This device remembers your choice.</p>

  {#if appState.caregivers.length > 0}
    <div class="people">
      {#each appState.caregivers as caregiver (caregiver.id)}
        <button class="btn" onclick={() => choose(caregiver.id)}>{caregiver.firstName}</button>
      {/each}
    </div>
  {/if}

  {#if appState.caregivers.length < MAX_CAREGIVERS}
    <label>
      {appState.caregivers.length > 0 ? "Or add yourself" : "Your first name"}
      <input type="text" bind:value={newName} placeholder="First name" autocomplete="off" />
    </label>
    <button class="btn solid" disabled={!newName.trim() || saving} onclick={addAndChoose}>
      {saving ? "Saving…" : "That's me"}
    </button>
  {/if}

  <JoinFamily />
</div>

<style>
  .welcome {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 14px;
    padding-top: 0;
  }
  .people {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .btn {
    flex: none;
    width: 100%;
  }
  input {
    background: var(--card);
  }
</style>
