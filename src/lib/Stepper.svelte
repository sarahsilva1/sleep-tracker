<script lang="ts">
  import Icon from "./Icon.svelte";

  let {
    value,
    onChange,
    step = 1,
    min = 0,
    max = Infinity,
    text,
    sub = "",
    mini = false,
    label,
  }: {
    value: number;
    onChange: (value: number) => void;
    step?: number;
    min?: number;
    max?: number;
    text: string;
    sub?: string;
    mini?: boolean;
    label: string;
  } = $props();

  const round = (n: number) => Math.round(n * 100) / 100;
  const down = () => onChange(round(Math.max(min, value - step)));
  const up = () => onChange(round(Math.min(max, value + step)));
</script>

{#if mini}
  <div class="ms">
    <button class="ibtn s" aria-label="Less {label}" disabled={value <= min} onclick={down}><Icon name="minus" /></button>
    <b>{text}</b>
    <button class="ibtn s" aria-label="More {label}" disabled={value >= max} onclick={up}><Icon name="plus" /></button>
  </div>
{:else}
  <div class="step">
    <button class="ibtn l" aria-label="Less {label}" disabled={value <= min} onclick={down}><Icon name="minus" /></button>
    <div class="mid">
      <div class="amt serif">{text}</div>
      {#if sub}<div class="of">{sub}</div>{/if}
    </div>
    <button class="ibtn l" aria-label="More {label}" disabled={value >= max} onclick={up}><Icon name="plus" /></button>
  </div>
{/if}
