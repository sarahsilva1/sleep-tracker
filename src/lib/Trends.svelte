<script lang="ts">
  import Icon, { type IconName } from "./Icon.svelte";
  import ChildChips from "./ChildChips.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { dayKey, dayStart } from "./days";
  import { dailyStats, averages, type DayStat } from "./trends";
  import { formatDuration, formatShortDate } from "./format";

  let span = $state<7 | 30>(7);
  let child = $derived(appState.selectedChild);
  let today = $derived(dayKey(clock.now));
  let stats = $derived(
    dailyStats(appState.selectedSessions, appState.selectedFeeds, appState.selectedDiapers, today, span, clock.now, today),
  );
  let avg = $derived(averages(stats));
  let basis = $derived(
    avg.fullDays === 0 ? "No full days yet" : `last ${avg.fullDays} full day${avg.fullDays === 1 ? "" : "s"}`,
  );

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const weekday = (key: string) => dayStart(key).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2);
</script>

{#snippet card(tone: string, icon: IconName, head: string, sub: string, pick: (s: DayStat) => number, show: (n: number) => string)}
  {@const max = Math.max(...stats.map(pick), 0.0001)}
  <section class="tcard {tone}">
    <div class="chead">
      <div class="dot {tone}"><Icon name={icon} /></div>
      <div class="ct">
        <h2 class="thead serif">{head}</h2>
        {#if sub}<div class="cdetail">{sub}</div>{/if}
      </div>
    </div>
    <div class="bars" class:month={span === 30} role="img" aria-label="{head}, by day">
      {#each stats as s, i (s.key)}
        <div class="bc" class:part={s.partial}>
          {#if span === 7}<div class="bv">{pick(s) > 0 ? show(pick(s)) : ""}</div>{/if}
          <div class="bb" class:zero={pick(s) === 0} style="height:{(pick(s) / max) * 62}px"></div>
          {#if span === 7}
            <div class="bl">{weekday(s.key)}</div>
          {:else}
            <div class="bl">{i === 0 || i === 14 || i === 29 ? formatShortDate(dayStart(s.key)) : ""}</div>
          {/if}
        </div>
      {/each}
    </div>
  </section>
{/snippet}

<div class="screen">
  <div class="top">
    <h1 class="title serif">Trends</h1>
    <div class="seg small">
      <button aria-pressed={span === 7} onclick={() => (span = 7)}>Week</button>
      <button aria-pressed={span === 30} onclick={() => (span = 30)}>Month</button>
    </div>
  </div>
  <ChildChips />
  <p class="basis">{avg.fullDays ? `Daily averages over the ${basis}` : "No full days yet. Averages appear after the first complete day."}</p>

  {#if child}
    {@render card(
      "sleep",
      "moon",
      avg.fullDays ? `${formatDuration(avg.sleepHours * 60)} of sleep a day` : "Sleep",
      avg.fullDays ? `Spread over about ${plural(Math.round(avg.sleepCount), "separate sleep")} a day` : "",
      (s) => s.sleepHours,
      (n) => `${n.toFixed(1)}h`,
    )}
    {#if child.trackFeeds}
      {@render card(
        "feed",
        "bottle",
        avg.fullDays ? `${plural(Math.round(avg.feedCount), "feed")} a day` : "Feeds",
        "",
        (s) => s.feedCount,
        (n) => String(n),
      )}
    {/if}
    {#if child.trackDiapers}
      {@render card(
        "diaper",
        "diaper",
        avg.fullDays ? `${plural(Math.round(avg.diaperCount), "diaper")} a day` : "Diapers",
        "",
        (s) => s.diaperCount,
        (n) => String(n),
      )}
    {/if}
    <p class="hint foot">Days run from 12 AM to 12 AM. Today is paler because it isn't over.</p>
  {/if}
</div>

<style>
  .basis {
    font-size: 15px;
    color: var(--muted);
    margin: -4px 2px 12px;
  }
  .seg.small {
    width: 150px;
    height: 38px;
  }
  .seg.small button {
    font-size: 14px;
  }
  .tcard {
    background: var(--card);
    border-radius: 20px;
    padding: 14px;
    margin-bottom: 10px;
  }
  .thead {
    font-size: 20px;
    line-height: 1.2;
    font-weight: 560;
  }
  .bars {
    display: flex;
    gap: 6px;
    align-items: flex-end;
    margin-top: 8px;
    height: 100px;
  }
  .bars.month {
    gap: 2px;
  }
  .bc {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
  }
  .bv,
  .bl {
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    white-space: nowrap;
    min-height: 15px;
  }
  .month .bl {
    overflow: visible;
    width: 0;
    display: flex;
    justify-content: center;
  }
  .bb {
    width: 100%;
    min-height: 2px;
    border-radius: 6px 6px 2px 2px;
    background: var(--m);
  }
  .bb.zero {
    min-height: 0;
  }
  .month .bb {
    border-radius: 3px 3px 1px 1px;
  }
  .bc.part .bb {
    opacity: 0.45;
  }
  .foot {
    margin: 4px 2px 0;
  }
</style>
