<script lang="ts">
  import Icon, { type IconName } from "./Icon.svelte";
  import DayTimeline from "./DayTimeline.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { dayKey, fractionOfDay, shiftDay } from "./days";
  import { sessionsTouchingDay, feedsOnDay, diapersOnDay, summarizeDay } from "./events";
  import { diaperTitle, feedTimeText, feedTitle, sidesText, sleepTimeText, sleepTitle } from "./describe";
  import { formatDayTitle, formatDuration, formatTime, oz } from "./format";
  import { getDayNote, setDayNote, updateSleepSession } from "./db";
  import { requestSync } from "./sync";

  let {
    dateKey,
    onBack,
    onChangeDay,
  }: { dateKey: string; onBack: () => void; onChangeDay: (key: string) => void } = $props();

  type Kind = "sleep" | "feed" | "diaper";

  let child = $derived(appState.selectedChild);
  let today = $derived(dayKey(clock.now));
  let isToday = $derived(dateKey === today);
  let filter = $state<Kind | null>(null);

  // Timeline (top-to-bottom, by the hour) or list (newest first); the choice is remembered on this device.
  const VIEW_KEY = "sleep-tracker:day-view";
  let view = $state<"timeline" | "list">(localStorage.getItem(VIEW_KEY) === "list" ? "list" : "timeline");
  function setView(next: "timeline" | "list") {
    view = next;
    localStorage.setItem(VIEW_KEY, next);
  }

  let sleeps = $derived(sessionsTouchingDay(appState.selectedSessions, dateKey, clock.now));
  let feeds = $derived(child?.trackFeeds ? feedsOnDay(appState.selectedFeeds, dateKey) : []);
  let diapers = $derived(child?.trackDiapers ? diapersOnDay(appState.selectedDiapers, dateKey) : []);
  let summary = $derived(
    summarizeDay(appState.selectedSessions, appState.selectedFeeds, appState.selectedDiapers, dateKey, clock.now),
  );

  interface Row {
    key: string;
    kind: Kind;
    icon: IconName;
    at: string; // sort key: when it started
    title: string;
    time: string;
    extra: string;
    note: string | null;
    open: () => void;
  }

  let rows = $derived.by((): Row[] => {
    const all: Row[] = [];
    for (const s of sleeps) {
      all.push({
        key: `s-${s.id}`,
        kind: "sleep",
        icon: "moon",
        at: s.startTime,
        title: sleepTitle(s, clock.now),
        time: sleepTimeText(s),
        extra: "",
        note: null,
        open: () => ui.open({ type: "editSleep", session: s }),
      });
    }
    for (const f of feeds) {
      all.push({
        key: `f-${f.id}`,
        kind: "feed",
        icon: f.kind === "nursing" ? "timer" : "bottle",
        at: f.startTime,
        title: feedTitle(f, appState.containers, clock.now),
        time: feedTimeText(f),
        extra: f.kind === "nursing" ? sidesText(f, clock.now) : "",
        note: f.note,
        open: () => ui.open({ type: "editFeed", feed: f }),
      });
    }
    for (const d of diapers) {
      all.push({
        key: `d-${d.id}`,
        kind: "diaper",
        icon: "diaper",
        at: d.time,
        title: diaperTitle(d),
        time: formatTime(d.time),
        extra: "",
        note: d.note,
        open: () => ui.open({ type: "editDiaper", diaper: d }),
      });
    }
    return all.filter((r) => filter === null || r.kind === filter).sort((a, b) => b.at.localeCompare(a.at));
  });

  let feedValue = $derived.by(() => {
    if (summary.nursedSeconds > 0) return formatDuration(summary.nursedSeconds / 60);
    if (summary.bottleOz > 0) return oz(summary.bottleOz);
    return "0";
  });
  let feedLabel = $derived.by(() => {
    const count = `${summary.feedCount} feed${summary.feedCount === 1 ? "" : "s"}`;
    return summary.nursedSeconds > 0 && summary.bottleOz > 0 ? `${count} · ${oz(summary.bottleOz)}` : count;
  });
  let diaperLabel = $derived.by(() => {
    const parts: string[] = [];
    if (summary.wet) parts.push(`${summary.wet} wet`);
    if (summary.dirty) parts.push(`${summary.dirty} dirty`);
    return parts.join(" · ") || "none yet";
  });

  // --- Timeline strip positions ---
  const pct = (iso: string) => fractionOfDay(new Date(iso), dateKey) * 100;
  const endPct = (iso: string | null) => fractionOfDay(iso ? new Date(iso) : clock.now, dateKey) * 100;
  let nowPct = $derived(fractionOfDay(clock.now, dateKey) * 100);

  // --- Day note ---
  let noteText = $state("");
  let noteOpen = $state(false);
  let noteDirty = $state(false);

  $effect(() => {
    const childId = appState.selectedChildId;
    const key = dateKey;
    if (!childId) return;
    getDayNote(childId, key).then((n) => {
      noteText = n?.text ?? "";
      noteOpen = noteText !== "";
      noteDirty = false;
    });
  });

  async function saveNote() {
    if (!child || !noteDirty) return;
    await setDayNote(child.id, dateKey, noteText.trim(), appState.deviceCaregiverId);
    noteDirty = false;
    requestSync();
  }

  // --- Exclude from predictions: applies to the sleeps that started on this day ---
  let ownSleeps = $derived(sleeps.filter((s) => dayKey(new Date(s.startTime)) === dateKey));
  let excluded = $derived(ownSleeps.length > 0 && ownSleeps.every((s) => s.excluded));

  async function toggleExcluded() {
    if (!child) return;
    const next = !excluded;
    for (const s of ownSleeps) await updateSleepSession(s.id, { excluded: next });
    await appState.changed(child.id);
  }
</script>

{#if child}
  <div class="screen">
    <div class="dayhead">
      <button class="ibtn" aria-label="Back to the week" onclick={onBack}><Icon name="left" /></button>
      <div class="dnav">
        <button aria-label="Previous day" onclick={() => onChangeDay(shiftDay(dateKey, -1))}><Icon name="left" /></button>
        <h1 class="serif">{isToday ? "Today" : formatDayTitle(dateKey)}</h1>
        <button aria-label="Next day" disabled={isToday} onclick={() => onChangeDay(shiftDay(dateKey, 1))}><Icon name="right" /></button>
      </div>
      <button class="ibtn" aria-label="Add an entry" onclick={() => ui.open({ type: "add", kind: "sleep", dateKey })}>
        <Icon name="plus" />
      </button>
    </div>

    <div class="pills">
      <button class="pill sleep" aria-pressed={filter === "sleep"} onclick={() => (filter = filter === "sleep" ? null : "sleep")}>
        <span class="v serif">{formatDuration(summary.sleepMinutes)}</span>
        <span class="k">{summary.sleepCount} sleep{summary.sleepCount === 1 ? "" : "s"}</span>
      </button>
      {#if child.trackFeeds}
        <button class="pill feed" aria-pressed={filter === "feed"} onclick={() => (filter = filter === "feed" ? null : "feed")}>
          <span class="v serif">{feedValue}</span>
          <span class="k">{feedLabel}</span>
        </button>
      {/if}
      {#if child.trackDiapers}
        <button class="pill diaper" aria-pressed={filter === "diaper"} onclick={() => (filter = filter === "diaper" ? null : "diaper")}>
          <span class="v serif">{summary.wet + summary.dirty}</span>
          <span class="k">{diaperLabel}</span>
        </button>
      {/if}
    </div>

    <div class="seg viewseg">
      <button aria-pressed={view === "timeline"} onclick={() => setView("timeline")}>Timeline</button>
      <button aria-pressed={view === "list"} onclick={() => setView("list")}>List</button>
    </div>

    {#if filter !== null}
      <div class="filtered">
        <span>
          {#if filter === "feed" && summary.leftSeconds + summary.rightSeconds > 0}
            Left {formatDuration(summary.leftSeconds / 60)} · Right {formatDuration(summary.rightSeconds / 60)}
          {:else}
            Showing only {filter === "sleep" ? "sleeps" : filter === "feed" ? "feeds" : "diapers"}
          {/if}
        </span>
        <button class="btn plain sm" onclick={() => (filter = null)}>Show all</button>
      </div>
    {/if}

    {#if view === "timeline"}
      <DayTimeline
        {dateKey}
        {sleeps}
        {feeds}
        {diapers}
        showFeeds={child.trackFeeds}
        showDiapers={child.trackDiapers}
        {filter}
        {isToday}
      />
    {:else}
      <!-- One lane per kind of entry, stacked, sharing one 24-hour scale. -->
      <div class="strip" role="img" aria-label="Timeline of the day, midnight to midnight">
        <div class="lane sleep">
          <span class="lic"><Icon name="moon" /></span>
          <div class="track">
            {#each sleeps as s (s.id)}
              <span class="blk" style="left:{pct(s.startTime)}%;width:{Math.max(endPct(s.endTime) - pct(s.startTime), 0.6)}%"></span>
            {/each}
            {#if isToday}<span class="now" style="left:{nowPct}%"></span>{/if}
          </div>
        </div>
        {#if child.trackFeeds}
          <div class="lane feed">
            <span class="lic"><Icon name="bottle" /></span>
            <div class="track">
              {#each feeds as f (f.id)}
                <span
                  class="blk"
                  class:bottle={f.kind === "bottle"}
                  style="left:{pct(f.startTime)}%;width:{f.kind === 'bottle' ? 0 : endPct(f.endTime) - pct(f.startTime)}%"
                ></span>
              {/each}
              {#if isToday}<span class="now" style="left:{nowPct}%"></span>{/if}
            </div>
          </div>
        {/if}
        {#if child.trackDiapers}
          <div class="lane diaper">
            <span class="lic"><Icon name="diaper" /></span>
            <div class="track">
              {#each diapers as d (d.id)}
                <span class="dotmark" class:dirty={d.kind === "dirty"} style="left:{pct(d.time)}%"></span>
              {/each}
              {#if isToday}<span class="now" style="left:{nowPct}%"></span>{/if}
            </div>
          </div>
        {/if}
        <div class="ticks"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>12 AM</span></div>
        {#if child.trackDiapers && diapers.length > 0}
          <div class="key"><span class="dotmark"></span>wet<span class="dotmark dirty"></span>dirty</div>
        {/if}
      </div>

      {#if rows.length === 0}
        <p class="none">{filter === null ? "Nothing logged this day." : "Nothing of that kind this day."}</p>
      {:else}
        <div class="list">
          {#each rows as r (r.key)}
            <button class="li" onclick={r.open}>
              <span class="dot {r.kind}"><Icon name={r.icon} /></span>
              <span class="x">
                <span class="a">{r.title}</span>
                <span class="b">{r.time}{r.note ? ` · ${r.note}` : ""}</span>
              </span>
              {#if r.extra}<span class="r">{r.extra}</span>{/if}
            </button>
          {/each}
        </div>
      {/if}
    {/if}

    {#if child.predictionsEnabled && ownSleeps.length > 0}
      <div class="list extra">
        <div class="set">
          <div>Exclude this day from predictions<small>For days that weren't typical, like travel or illness.</small></div>
          <button class="sw" role="switch" aria-checked={excluded} aria-label="Exclude this day from predictions" onclick={toggleExcluded}></button>
        </div>
      </div>
    {/if}

    {#if noteOpen}
      <textarea
        class="daynote"
        rows="3"
        aria-label="Note for the day"
        placeholder="Anything worth remembering about this day"
        bind:value={noteText}
        oninput={() => (noteDirty = true)}
        onblur={saveNote}
      ></textarea>
    {:else}
      <button class="link addnote" onclick={() => (noteOpen = true)}>Add a note for the day</button>
    {/if}
  </div>
{/if}

<style>
  .dayhead {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
  }
  .dnav {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    color: var(--muted);
  }
  .dnav h1 {
    font-size: 22px;
    font-weight: 560;
    color: var(--ink);
    white-space: nowrap;
  }
  .dnav button {
    width: 34px;
    height: 40px;
    display: grid;
    place-items: center;
  }
  .dnav :global(svg.i) {
    width: 18px;
    height: 18px;
  }
  .strip {
    background: var(--card);
    border-radius: 18px;
    padding: 14px 14px 10px 10px;
    margin: 0 0 10px;
  }
  .lane {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
  }
  .lic {
    width: 22px;
    display: grid;
    place-items: center;
    color: var(--d);
    flex: none;
  }
  .lic :global(svg.i) {
    width: 18px;
    height: 18px;
  }
  .track {
    position: relative;
    flex: 1;
    height: 28px;
    border-radius: 8px;
    /* Faint lines every six hours. */
    background:
      linear-gradient(to right, transparent calc(100% - 1px), var(--line) 0) 0 0 / 25% 100%,
      var(--bg);
    overflow: hidden;
  }
  .blk {
    position: absolute;
    top: 0;
    bottom: 0;
    min-width: 3px;
    background: var(--m);
    border-radius: 5px;
  }
  .feed .blk {
    top: 4px;
    bottom: 4px;
    border-radius: 3px;
  }
  /* A bottle is a moment, drawn as a slim darker bar. */
  .feed .blk.bottle {
    background: var(--d);
    margin-left: -1.5px;
  }
  .dotmark {
    position: absolute;
    top: 50%;
    width: 9px;
    height: 9px;
    margin: -4.5px 0 0 -4.5px;
    border-radius: 50%;
    background: var(--diaper-m);
  }
  .dotmark.dirty {
    background: var(--diaper-d);
  }
  .now {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--ink);
  }
  .ticks {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    margin: 8px 0 0 30px;
  }
  .key {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    margin-top: 6px;
  }
  .key .dotmark {
    position: static;
    margin: 0 0 0 8px;
  }
  .pills {
    display: flex;
    gap: 6px;
    margin: 14px 0 10px;
  }
  .viewseg {
    height: 40px;
    margin-bottom: 10px;
  }
  .viewseg button {
    font-size: 15px;
  }
  .pill {
    flex: 1;
    min-width: 0;
    border-radius: 16px;
    background: var(--t);
    color: var(--d);
    padding: 9px 12px;
    display: flex;
    flex-direction: column;
  }
  .pill[aria-pressed="true"] {
    box-shadow: inset 0 0 0 2px var(--d);
  }
  .pill .v {
    font-size: 18px;
    white-space: nowrap;
  }
  .pill .k {
    font-size: 13px;
    font-weight: 600;
    margin-top: 1px;
  }
  .filtered {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 15px;
    color: var(--muted);
    margin: 2px 2px 10px;
  }
  .li .x {
    display: flex;
    flex-direction: column;
  }
  .none {
    color: var(--muted);
    padding: 18px 2px;
  }
  .extra {
    margin-top: 10px;
  }
  .daynote {
    margin-top: 10px;
    background: var(--card);
    border-radius: 18px;
    padding: 12px 14px;
  }
  .addnote {
    display: inline-block;
    margin: 16px 2px 0;
  }
</style>
