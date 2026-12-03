<script lang="ts" module>
  export type Tab = "today" | "history" | "milk" | "trends";
</script>

<script lang="ts">
  import Icon, { type IconName } from "./Icon.svelte";

  let { tab, onSelect, milkAlert = false }: { tab: Tab; onSelect: (tab: Tab) => void; milkAlert?: boolean } = $props();

  const TABS: { id: Tab; label: string; icon: IconName }[] = [
    { id: "today", label: "Today", icon: "home" },
    { id: "history", label: "History", icon: "cal" },
    { id: "milk", label: "Milk", icon: "bag" },
    { id: "trends", label: "Trends", icon: "trend" },
  ];
</script>

<nav class="tabs" aria-label="Sections">
  {#each TABS as t (t.id)}
    <button class="tab" aria-current={tab === t.id ? "page" : undefined} onclick={() => onSelect(t.id)}>
      <span class="tw">
        <Icon name={t.icon} />
        {#if t.id === "milk" && milkAlert}
          <span class="pip" aria-label="Milk needs attention">!</span>
        {/if}
      </span>
      {t.label}
    </button>
  {/each}
</nav>

<style>
  .tabs {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: 0;
    width: 100%;
    max-width: 480px;
    height: calc(var(--tabbar-h) + env(safe-area-inset-bottom));
    padding: 8px 10px env(safe-area-inset-bottom);
    background: var(--card);
    border-top: 1px solid var(--line);
    display: flex;
    z-index: 10;
  }
  .tab {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
  }
  .tab[aria-current="page"] {
    color: var(--ink);
  }
  .tab[aria-current="page"] :global(svg.i) {
    stroke-width: 2.1;
  }
  .tw {
    position: relative;
    display: flex;
  }
  .pip {
    position: absolute;
    top: -6px;
    right: -11px;
    width: 17px;
    height: 17px;
    border-radius: 9px;
    background: var(--warn-dot);
    color: #2e2a27;
    font-size: 13px;
    font-weight: 800;
    line-height: 17px;
    text-align: center;
    box-shadow: 0 0 0 2px var(--card);
  }
</style>
