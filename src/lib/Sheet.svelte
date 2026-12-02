<script lang="ts">
  import type { Snippet } from "svelte";

  let { onClose, children, tone = "" }: { onClose: () => void; children: Snippet; tone?: string } = $props();

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") onClose();
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="wrap">
  <button class="dim" aria-label="Close" onclick={onClose}></button>
  <div class="sheet {tone}" role="dialog" aria-modal="true">
    {@render children()}
  </div>
</div>

<style>
  .wrap {
    position: fixed;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
  }
  .dim {
    position: absolute;
    inset: 0;
    background: var(--dim);
    animation: fade 0.18s ease-out;
  }
  .sheet {
    position: relative;
    width: 100%;
    max-width: 480px;
    max-height: 92dvh;
    overflow-y: auto;
    background: var(--card);
    border-radius: 30px 30px 0 0;
    padding: 20px 16px calc(20px + env(safe-area-inset-bottom));
    animation: rise 0.24s cubic-bezier(0.16, 1, 0.3, 1);
  }
  @keyframes rise {
    from {
      transform: translateY(40px);
      opacity: 0;
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
</style>
