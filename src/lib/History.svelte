<script lang="ts">
  import Icon from "./Icon.svelte";
  import ChildChips from "./ChildChips.svelte";
  import DayView from "./DayView.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { dayKey, dayStart, daysEndingAt, fractionOfDay, shiftDay } from "./days";
  import { sessionsTouchingDay, feedsOnDay, diapersOnDay, summarizeDay } from "./events";
  import { formatDuration, formatShortDate } from "./format";

  let openDay = $state<string | null>(null);
  let lastKey = $state(dayKey());
  let show = $state({ sleep: true, feed: true, diaper: true });

  let child = $derived(appState.selectedChild);
  let today = $derived(dayKey(clock.now));
  let keys = $derived(daysEndingAt(lastKey, 7));
  let isCurrentWeek = $derived(lastKey >= today);

  let rangeText = $derived.by(() => {
    const a = dayStart(keys[0]);
    const b = dayStart(keys[6]);
    return a.getMonth() === b.getMonth()
      ? `${formatShortDate(a)} – ${b.getDate()}`
      : `${formatShortDate(a)} – ${formatShortDate(b)}`;
  });

  /** Which way the week last changed, so the new week slides in from that side. */
  let dir = $state<"prev" | "next" | null>(null);

  function go(delta: -1 | 1): boolean {
    if (delta === 1 && isCurrentWeek) return false;
    const next = shiftDay(lastKey, delta * 7);
    lastKey = next > today ? today : next;
    dir = delta === 1 ? "next" : "prev";
    return true;
  }

  // Swiping the chart sideways changes the week: right for the week before, left for the week after.
  const SWIPE_COMMIT_PX = 56;
  let drag: { id: number; x: number; y: number; t: number; active: boolean } | null = null;
  let offset = $state(0);
  let settling = $state(false);
  let suppressClick = false;

  function swipeStart(e: PointerEvent) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, active: false };
    suppressClick = false;
    settling = false;
  }

  function swipeMove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      // Only a clearly sideways move counts; up and down stays the page's own scrolling.
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      drag.active = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    // There is nothing after the current week, so the chart resists instead of following.
    offset = dx < 0 && isCurrentWeek ? dx * 0.2 : dx;
  }

  function swipeEnd(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const quick = Math.abs(dx) / Math.max(1, e.timeStamp - drag.t) > 0.5;
    const wasSwipe = drag.active;
    drag = null;
    if (!wasSwipe) return;
    // The finger lifts over a day column; that must not also open the day.
    suppressClick = true;
    const far = Math.abs(dx) > SWIPE_COMMIT_PX || (quick && Math.abs(dx) > 24);
    if (!(far && go(dx > 0 ? -1 : 1))) settling = true;
    offset = 0;
  }

  function swipeCancel() {
    if (drag?.active) settling = true;
    drag = null;
    offset = 0;
  }

  function guardClick(e: MouseEvent) {
    if (!suppressClick) return;
    suppressClick = false;
    e.stopPropagation();
    e.preventDefault();
  }

  interface Mark {
    kind: "s" | "f" | "d";
    top: number; // percent of the day
    height: number; // percent of the day (0 for a moment)
  }

  /** A bottle or diaper is a moment; drawn as a short bar. Nursing shorter than this still gets this height. */
  const MIN_FEED_PERCENT = 0.9;

  function marksFor(key: string): Mark[] {
    if (!child) return [];
    const now = clock.now;
    const marks: Mark[] = [];
    const span = (start: Date, end: Date, kind: Mark["kind"]) => {
      const top = fractionOfDay(start, key) * 100;
      const bottom = fractionOfDay(end, key) * 100;
      marks.push({ kind, top, height: Math.max(bottom - top, kind === "f" ? MIN_FEED_PERCENT : 0.3) });
    };
    if (show.sleep) {
      for (const s of sessionsTouchingDay(appState.selectedSessions, key, now)) {
        span(new Date(s.startTime), s.endTime ? new Date(s.endTime) : now, "s");
      }
    }
    if (show.feed && child.trackFeeds) {
      for (const f of feedsOnDay(appState.selectedFeeds, key)) {
        span(new Date(f.startTime), f.endTime ? new Date(f.endTime) : now, "f");
      }
    }
    if (show.diaper && child.trackDiapers) {
      for (const d of diapersOnDay(appState.selectedDiapers, key)) {
        marks.push({ kind: "d", top: fractionOfDay(new Date(d.time), key) * 100, height: 0 });
      }
    }
    return marks;
  }

  let todaySummary = $derived.by(() => {
    if (!child) return "";
    const s = summarizeDay(appState.selectedSessions, appState.selectedFeeds, appState.selectedDiapers, today, clock.now);
    const parts = [`${formatDuration(s.sleepMinutes)} sleep`];
    if (child.trackFeeds) parts.push(`${s.feedCount} feed${s.feedCount === 1 ? "" : "s"}`);
    if (child.trackDiapers) parts.push(`${s.wet + s.dirty} diaper${s.wet + s.dirty === 1 ? "" : "s"}`);
    return parts.join(" · ");
  });

  const AXIS = [
    { hour: 0, label: ["12", "AM"] },
    { hour: 6, label: ["6", "AM"] },
    { hour: 12, label: ["12", "PM"] },
    { hour: 18, label: ["6", "PM"] },
  ];

  function weekday(key: string): string {
    return dayStart(key).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2);
  }
</script>

{#if openDay}
  <DayView dateKey={openDay} onBack={() => (openDay = null)} onChangeDay={(key) => (openDay = key)} />
{:else if child}
  <div class="screen">
    <div class="top">
      <h1 class="title serif">{child.name}'s week</h1>
      <div class="range">
        <button class="ibtn s" aria-label="Previous week" onclick={() => go(-1)}><Icon name="left" /></button>
        <span>{rangeText}</span>
        <button class="ibtn s" aria-label="Next week" disabled={isCurrentWeek} onclick={() => go(1)}>
          <Icon name="right" />
        </button>
      </div>
    </div>
    <ChildChips />

    {#if child.trackFeeds || child.trackDiapers}
      <div class="filters">
        <button class="fchip sleep" aria-pressed={show.sleep} onclick={() => (show.sleep = !show.sleep)}><i></i>Sleep</button>
        {#if child.trackFeeds}
          <button class="fchip feed" aria-pressed={show.feed} onclick={() => (show.feed = !show.feed)}><i></i>Feeds</button>
        {/if}
        {#if child.trackDiapers}
          <button class="fchip diaper" aria-pressed={show.diaper} onclick={() => (show.diaper = !show.diaper)}><i></i>Diapers</button>
        {/if}
      </div>
    {/if}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="swipe"
      onpointerdown={swipeStart}
      onpointermove={swipeMove}
      onpointerup={swipeEnd}
      onpointercancel={swipeCancel}
      onclickcapture={guardClick}
    >
      <div class="weekclip">
        {#key lastKey}
          <div
            class="week {dir ?? ''}"
            class:settling
            style:transform={offset ? `translateX(${offset}px)` : null}
            onanimationend={() => (dir = null)}
          >
            {#each keys as key (key)}
              <button class="dh" class:on={key === today} aria-label="Open {formatShortDate(dayStart(key))}" onclick={() => (openDay = key)}>
                {weekday(key)}<b>{dayStart(key).getDate()}</b>
              </button>
            {/each}
          </div>
        {/key}
      </div>

      <div class="chart">
        {#each AXIS as a (a.hour)}
          <div class="axis" class:first={a.hour === 0} style="top:{(a.hour / 24) * 100}%">{a.label[0]}<br />{a.label[1]}</div>
        {/each}
        <div class="colclip">
          {#key lastKey}
            <div
              class="cols {dir ?? ''}"
              class:settling
              style:transform={offset ? `translateX(${offset}px)` : null}
              onanimationend={() => (dir = null)}
            >
              {#each keys as key (key)}
                <button class="dcol" aria-label="Open {formatShortDate(dayStart(key))}" onclick={() => (openDay = key)}>
                  {#each marksFor(key) as m, i (i)}
                    <span class="ev {m.kind}" style="top:{m.top}%;{m.kind === 'd' ? '' : `height:${m.height}%`}"></span>
                  {/each}
                  {#if key === today}
                    <span class="now" style="top:{fractionOfDay(clock.now, key) * 100}%"></span>
                  {/if}
                </button>
              {/each}
            </div>
          {/key}
        </div>
        {#each [6, 12, 18] as hour (hour)}
          <div class="grid" style="top:{(hour / 24) * 100}%"></div>
        {/each}
      </div>
    </div>

    {#if isCurrentWeek}
      <button class="sum" onclick={() => (openDay = today)}>
        <span class="t"><span class="a">Today so far</span><span class="b">{todaySummary}</span></span>
        <Icon name="right" />
      </button>
    {/if}
  </div>
{/if}

<style>
  .range {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 15px;
    color: var(--muted);
    font-weight: 600;
    white-space: nowrap;
  }
  .filters {
    display: flex;
    gap: 8px;
    margin: 0 0 12px;
  }
  .fchip {
    height: 34px;
    padding: 0 12px 0 10px;
    border-radius: 17px;
    background: var(--t);
    color: var(--d);
    font-size: 14px;
    font-weight: 650;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .fchip i {
    width: 10px;
    height: 10px;
    border-radius: 5px;
    background: var(--m);
  }
  .fchip.diaper i {
    background: var(--d);
  }
  .fchip[aria-pressed="false"] {
    background: var(--chip);
    color: var(--muted);
  }
  .fchip[aria-pressed="false"] i {
    background: var(--track);
  }
  /* The week header and chart: sideways swipes change the week, up and down still scrolls the page. */
  .swipe {
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
  }
  /* The days slide inside these, so they never cover the hour labels or widen the page. */
  .weekclip {
    margin-left: 34px;
    overflow: hidden;
  }
  .week {
    display: flex;
    gap: 4px;
  }
  .week.settling,
  .cols.settling {
    transition: transform 0.2s ease-out;
  }
  .week.prev,
  .cols.prev {
    animation: from-before 0.22s ease-out;
  }
  .week.next,
  .cols.next {
    animation: from-after 0.22s ease-out;
  }
  @keyframes from-before {
    from {
      transform: translateX(-30%);
      opacity: 0;
    }
  }
  @keyframes from-after {
    from {
      transform: translateX(30%);
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .week.prev,
    .cols.prev,
    .week.next,
    .cols.next {
      animation: none;
    }
    .week.settling,
    .cols.settling {
      transition: none;
    }
  }
  .dh {
    flex: 1;
    text-align: center;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    height: 44px;
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 1px;
  }
  .dh b {
    font-size: 16px;
    color: var(--ink);
    font-weight: 650;
  }
  .dh.on {
    background: var(--ink);
    color: var(--bg);
  }
  .dh.on b {
    color: var(--bg);
  }
  .chart {
    position: relative;
    margin-top: 6px;
    height: 432px;
  }
  .axis {
    position: absolute;
    left: 0;
    width: 30px;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    text-align: right;
    transform: translateY(-50%);
    line-height: 1.05;
  }
  .axis.first {
    transform: none;
  }
  .grid {
    position: absolute;
    left: 34px;
    right: 0;
    border-top: 1px dashed var(--line);
    pointer-events: none;
  }
  .colclip {
    position: absolute;
    left: 34px;
    right: 0;
    top: 0;
    bottom: 0;
    overflow: hidden;
  }
  .cols {
    position: absolute;
    inset: 0;
    display: flex;
    gap: 4px;
  }
  .dcol {
    flex: 1;
    position: relative;
    background: var(--card);
    border-radius: 8px;
    overflow: hidden;
  }
  .ev {
    position: absolute;
    left: 0;
    right: 0;
  }
  .ev.s {
    background: var(--sleep-m);
    border-radius: 4px;
  }
  .ev.f {
    background: var(--feed-m);
    border-radius: 2px;
  }
  .ev.d {
    background: var(--diaper-d);
    left: 28%;
    right: 28%;
    height: 3px;
    margin-top: -1.5px;
    border-radius: 2px;
  }
  .now {
    position: absolute;
    left: 0;
    right: 0;
    height: 2px;
    background: var(--ink);
  }
  .sum {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    background: var(--card);
    border-radius: 18px;
    padding: 11px 14px;
    margin-top: 10px;
    color: var(--muted);
  }
  .sum .t {
    flex: 1;
    display: flex;
    flex-direction: column;
  }
  .sum .a {
    font-size: 16px;
    font-weight: 650;
    color: var(--ink);
  }
  .sum .b {
    font-size: 14px;
    margin-top: 1px;
  }
</style>
