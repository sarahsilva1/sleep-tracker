<script lang="ts">
  import { appState } from "./appState.svelte";
  import { syncConfigured } from "./supabaseClient";
  import { joinFamilyWithSetupCode, hasJoinedFamily, fullSync, startAutoSync } from "./sync";

  /**
   * Shown on the first-run screens so a second caregiver can join an
   * existing family straight away, instead of first creating a child that
   * would then be duplicated.
   */
  let open = $state(false);
  let code = $state("");
  let busy = $state(false);
  let error = $state("");
  let joined = $state(hasJoinedFamily());

  async function join() {
    if (!code.trim() || busy) return;
    busy = true;
    error = "";
    try {
      await joinFamilyWithSetupCode(code);
      joined = true;
      await fullSync();
      await appState.reloadAll();
      startAutoSync();
    } catch (e: any) {
      error = joined
        ? "Joined, but the first sync didn't finish. Check the connection; it will retry by itself."
        : /fetch|network/i.test(e?.message ?? "")
          ? "Couldn't reach the sync service. Check the connection and try again."
          : (e?.message ?? "That code is invalid or has expired.");
    }
    busy = false;
  }
</script>

{#if syncConfigured && !joined}
  <div class="join">
    {#if open}
      <label>
        Sync code from the other device
        <input type="text" placeholder="XXXX-XXXX" autocapitalize="characters" autocomplete="off" bind:value={code} />
      </label>
      <button class="btn" disabled={!code.trim() || busy} onclick={join}>{busy ? "Joining…" : "Join"}</button>
      <p class="hint">
        Get it on the device that already has your family: Settings, Sync, then "Create a sync code" (or "Add a device"
        if it is already syncing). A code works once and lasts 30 minutes.
      </p>
    {:else}
      <button class="link" onclick={() => (open = true)}>Joining a family that already uses this app? Enter a sync code</button>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
{:else if joined && error}
  <p class="error" role="alert">{error}</p>
{/if}

<style>
  .join {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 10px;
    padding-top: 18px;
    border-top: 1px solid var(--line);
  }
  .btn {
    flex: none;
    width: 100%;
  }
  input {
    background: var(--card);
    letter-spacing: 0.06em;
  }
  .hint {
    margin: 0;
  }
  .link {
    text-align: left;
    line-height: 1.4;
  }
</style>
