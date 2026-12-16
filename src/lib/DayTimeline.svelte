<script lang="ts">
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { fractionOfDay } from "./days";
  import { compactRange, diaperTitle, feedTimeText, feedTitle, sidesText, sleepTimeText, sleepTitle } from "./describe";
  import { feedDurationSeconds } from "./db";
  import { formatDuration, formatTime, oz } from "./format";
  import type { SleepSession, Feed, Diaper } from "./types";

  /**
   * The day from top (midnight) to bottom, one hour per row, with a lane
   * each for sleep, feeds and diapers so nothing overlaps. Every block is
   * a button that opens the entry.
   */
  let {
    dateKey,
    sleeps,
    feeds,
    diapers,
    showFeeds,
    showDiapers,
    filter,
    isToday,
  }: {
    dateKey: string;
    sleeps: SleepSession[];
    feeds: Feed[];
    diapers: Diaper[];
    showFeeds: boolean;
    showDiapers: boolean;
    filter: "sleep" | "feed" | "diaper" | null;
    isToday: boolean;
  } = $props();

  const HOUR_PX = 64;
  /** Shortest block that can still hold a line of text. */
  const MIN_BLOCK_PX = 18;
  /** Blocks at least this tall get a second line. */
  const TWO_LINES_PX = 38;

  const y = (moment: Date) => fractionOfDay(moment, dateKey) * 24 * HOUR_PX;

  // Today stops at the end of the current hour; other days show all 24.
  let lastHour = $derived(isToday ? Math.min(24, clock.now.getHours() + 1) : 24);
  let height = $derived(lastHour * HOUR_PX);
  let hours = $derived(Array.from({ length: lastHour + 1 }, (_, h) => h));

  function hourLabel(h: number): string {
    const d = new Date(2000, 0, 1, h % 24);
    return d.toLocaleTimeString(undefined, { hour: "numeric" });
  }

  interface Block {
    key: string;
    top: number;
    height: number;
    title: string;
    sub: string;
    label: string; // read out by screen readers
    open: () => void;
    tone?: string;
  }

  /**
   * Short entries are drawn taller than their real length so their label
   * fits. When that would make one sit on top of the next, the later one
   * is nudged down just enough to clear it.
   */
  function spread(blocks: Block[]): Block[] {
    const sorted = [...blocks].sort((a, b) => a.top - b.top);
    let floor = -Infinity;
    for (const b of sorted) {
      if (b.top < floor) b.top = floor;
      floor = b.top + b.height + 2;
    }
    return sorted;
  }

  // The timeline never scrolls by itself. On today's timeline a link jumps to the current time,
  // but only when "now" is further down than the screen shows before any scrolling: early in
  // the day everything fits and the link would do nothing.
  let nowLine = $state<HTMLElement | null>(null);
  let nowBelowFold = $state(false);
  function jumpToNow() {
    nowLine?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  /** Where the now line sits on the unscrolled page, against the space above the tab bar. */
  function measureNow() {
    if (!nowLine) return;
    const fromPageTop = nowLine.getBoundingClientRect().top + window.scrollY;
    const visibleBottom = document.querySelector("nav.tabs")?.getBoundingClientRect().top ?? window.innerHeight;
    // Room for the "now" label under the line.
    nowBelowFold = fromPageTop + 24 > visibleBottom;
  }
  // Measured from the unscrolled position, so the link never appears or vanishes while scrolling
  // (which would shift the timeline under the finger). Re-measured as the line moves down the day.
  let nowY = $derived(Math.round(y(clock.now)));
  $effect(() => {
    void nowY;
    void nowLine;
    measureNow();
  });
  $effect(() => {
    window.addEventListener("resize", measureNow);
    return () => window.removeEventListener("resize", measureNow);
  });

  let sleepBlocks = $derived(spread(
    sleeps.map((s): Block => {
      const start = new Date(s.startTime);
      const end = s.endTime ? new Date(s.endTime) : clock.now;
      const top = y(start);
      const mins = (end.getTime() - start.getTime()) / 60000;
      return {
        key: s.id,
        top,
        height: Math.max(y(end) - top, MIN_BLOCK_PX),
        title: `${s.endTime ? "Slept" : "Asleep"} ${formatDuration(mins)}`,
        sub: s.endTime ? compactRange(s.startTime, s.endTime) : sleepTimeText(s),
        label: `${sleepTitle(s, clock.now)}, ${sleepTimeText(s)}`,
        open: () => ui.open({ type: "editSleep", session: s }),
      };
    }),
  ));

  let feedBlocks = $derived(spread(
    feeds.map((f): Block => {
      const start = new Date(f.startTime);
      const end = f.endTime ? new Date(f.endTime) : clock.now;
      const top = y(start);
      const nursing = f.kind === "nursing";
      const mins = Math.max(1, Math.round(feedDurationSeconds(f, clock.now) / 60));
      return {
        key: f.id,
        top,
        height: Math.max(nursing ? y(end) - top : 0, MIN_BLOCK_PX),
        title: nursing ? (f.endTime ? `Nursed ${mins}m` : `Nursing ${mins}m`) : `Bottle ${oz(f.amountOz ?? 0)}`,
        sub: nursing ? sidesText(f, clock.now) || feedTimeText(f) : formatTime(f.startTime),
        label: `${feedTitle(f, appState.containers, clock.now)}, ${feedTimeText(f)}`,
        open: () => ui.open({ type: "editFeed", feed: f }),
        tone: nursing ? "" : "bottle",
      };
    }),
  ));

  let diaperBlocks = $derived(spread(
    diapers.map((d): Block => ({
      key: d.id,
      // A change is a moment: its pill is centred on the time.
      top: y(new Date(d.time)) - MIN_BLOCK_PX / 2,
      height: MIN_BLOCK_PX,
      title: d.kind === "wet" ? "Wet" : "Dirty",
      sub: "",
      label: `${diaperTitle(d)}, ${formatTime(d.time)}`,
      open: () => ui.open({ type: "editDiaper", diaper: d }),
      tone: d.kind,
    })),
  ));
</script>

{#snippet lane(tone: string, blocks: Block[], dim: boolean)}
  <div class="lane {tone}" class:dim>
    {#each blocks as b (b.key)}
      <button
        class="blk {b.tone ?? ''}"
        class:tall={b.height >= TWO_LINES_PX}
        style="top:{b.top}px;height:{b.height}px"
        aria-label={b.label}
        onclick={b.open}
      >
        <span class="t">{b.title}</span>
        {#if b.height >= TWO_LINES_PX && b.sub}<span class="s">{b.sub}</span>{/if}
      </button>
    {/each}
  </div>
{/snippet}

<div class="tl">
  {#if isToday && nowBelowFold}
    <button class="link jump" onclick={jumpToNow}>Jump to now</button>
  {/if}
  <div class="heads">
    <span class="h sleep wide"><Icon name="moon" />Sleep</span>
    {#if showFeeds}<span class="h feed wide"><Icon name="bottle" />Feeds</span>{/if}
    {#if showDiapers}<span class="h diaper"><Icon name="diaper" /></span>{/if}
  </div>

  <div class="body" style="height:{height}px">
    {#each hours as h (h)}
      <div class="hour" style="top:{h * HOUR_PX}px"><span>{hourLabel(h)}</span></div>
    {/each}

    <div class="lanes">
      {@render lane("sleep wide", sleepBlocks, filter !== null && filter !== "sleep")}
      {#if showFeeds}{@render lane("feed wide", feedBlocks, filter !== null && filter !== "feed")}{/if}
      {#if showDiapers}{@render lane("diaper", diaperBlocks, filter !== null && filter !== "diaper")}{/if}
    </div>

    {#if isToday}
      <div class="now" bind:this={nowLine} style="top:{y(clock.now)}px"><span>now</span></div>
    {/if}
  </div>
</div>

<style>
  .tl {
    background: var(--card);
    border-radius: 20px;
    padding: 12px 10px 16px 8px;
    --gutter: 46px;
  }
  .jump {
    display: block;
    margin: 0 4px 10px auto;
  }
  .heads,
  .lanes {
    display: flex;
    gap: 4px;
    margin-left: var(--gutter);
  }
  .heads {
    margin-bottom: 10px;
  }
  .h {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 13px;
    font-weight: 650;
    color: var(--d);
    white-space: nowrap;
  }
  /* Sleep gets the most room (its blocks carry a time range), feeds a little less, diapers the least. */
  .h.wide,
  .lane.wide {
    flex: 2.1;
  }
  .h.sleep,
  .lane.sleep {
    flex: 2.5;
  }
  .h :global(svg.i) {
    width: 17px;
    height: 17px;
  }
  .body {
    position: relative;
  }
  .hour {
    position: absolute;
    left: 0;
    right: 0;
    border-top: 1px solid var(--line);
  }
  .hour span {
    position: absolute;
    top: -8px;
    left: 0;
    width: calc(var(--gutter) - 8px);
    text-align: right;
    font-size: 12px;
    font-weight: 600;
    line-height: 16px;
    color: var(--muted);
    background: var(--card);
    white-space: nowrap;
  }
  .lanes {
    position: absolute;
    inset: 0;
    margin-left: var(--gutter);
  }
  .lane {
    position: relative;
    flex: 1;
    min-width: 0;
    transition: opacity 0.15s;
  }
  .lane.dim {
    opacity: 0.18;
    pointer-events: none;
  }
  .blk {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    padding: 1px 6px;
    border-radius: 6px;
    background: var(--m);
    color: var(--on-m);
    /* A hairline in the page colour separates blocks that touch. */
    box-shadow: 0 0 0 1px var(--card);
    overflow: hidden;
    text-align: left;
  }
  .blk.tall {
    padding-top: 4px;
    border-radius: 8px;
  }
  .blk .t {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 16px;
    white-space: nowrap;
  }
  .blk .s {
    font-size: 11px;
    font-weight: 500;
    line-height: 14px;
    white-space: nowrap;
  }
  /* Bottles and dirty diapers take the deeper shade of their colour. */
  .blk.bottle,
  .blk.dirty {
    background: var(--d);
    color: var(--on-d);
  }
  .diaper .blk {
    border-radius: 9px;
    padding: 1px 0;
    align-items: center;
  }
  .now {
    position: absolute;
    left: var(--gutter);
    right: 0;
    border-top: 2px solid var(--ink);
    pointer-events: none;
  }
  .now span {
    position: absolute;
    right: 0;
    top: 2px;
    font-size: 11px;
    font-weight: 700;
    color: var(--ink);
  }
</style>
