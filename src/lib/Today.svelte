<script lang="ts">
  import Icon from "./Icon.svelte";
  import SyncBanner from "./SyncBanner.svelte";
  import SleepPaceBanner from "./SleepPaceBanner.svelte";
  import SleepCard from "./SleepCard.svelte";
  import FeedCard from "./FeedCard.svelte";
  import DiaperCard from "./DiaperCard.svelte";
  import ChildChips from "./ChildChips.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { timeAwareGreeting, greetingEmoji } from "./greeting";

  let { onOpenSettings }: { onOpenSettings: () => void } = $props();
</script>

<div class="screen">
  <div class="top">
    <h1 class="hello serif">
      {appState.deviceCaregiver ? timeAwareGreeting(appState.deviceCaregiver.firstName, clock.now) : "Today"}
      <span class="emoji" aria-hidden="true">{greetingEmoji(clock.now)}</span>
    </h1>
    <button class="ibtn" aria-label="Settings" onclick={onOpenSettings}><Icon name="sliders" /></button>
  </div>
  <ChildChips />
  <SyncBanner />

  {#if appState.selectedChild}
    <!-- Remounted per child so a half-open timer or a saved note never carries over to the other child. -->
    {#key appState.selectedChildId}
      <SleepPaceBanner />
      <SleepCard />
      {#if appState.selectedChild.trackFeeds}<FeedCard />{/if}
      {#if appState.selectedChild.trackDiapers}<DiaperCard />{/if}
    {/key}
  {/if}
</div>

<style>
  .emoji {
    font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
    font-weight: 400;
    letter-spacing: 0;
  }
  .hello {
    font-size: 22px;
    font-weight: 560;
  }
</style>
