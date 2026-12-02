<script lang="ts">
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { SavedNote } from "./savedNote.svelte";
  import {
    startNursing,
    tapNursingSide,
    finishNursing,
    logQuickNursing,
    setNursingSides,
    setFeedDeleted,
    nursingSeconds,
    db,
  } from "./db";
  import TimeChip from "./TimeChip.svelte";
  import { agoText, formatClock, formatTime, minutesLabel } from "./format";
  import { feedTitle } from "./describe";
  import type { Feed, Side } from "./types";

  /** A timer left running this long gets a gentle "Still nursing?" check. */
  const STILL_NURSING_AFTER_MS = 45 * 60 * 1000;
  const SNOOZE_MS = 15 * 60 * 1000;

  let child = $derived(appState.selectedChild);
  let feeds = $derived(appState.selectedFeeds);
  let running = $derived(feeds.find((f) => f.kind === "nursing" && f.endTime === null) ?? null);
  let finished = $derived(feeds.filter((f) => f.endTime !== null));
  let last = $derived(
    finished.length ? finished.reduce((a, b) => ((a.endTime ?? a.startTime) > (b.endTime ?? b.startTime) ? a : b)) : null,
  );
  // The most recent nursing session; its starting side is only shown when it is known.
  let lastNursing = $derived(finished.filter((f) => f.kind === "nursing").at(-1) ?? null);

  /** The timer is open but no side has been tapped yet: nothing is saved or counting. */
  let timerOpen = $state(false);
  let busy = $state(false);
  let snoozedUntil = $state(0);
  const note = new SavedNote<{ text: string; id: string; kind: "quick" | "cancelled" }>();

  // If a timer is running (started here or on the other phone), the card shows it.
  let showTimer = $derived(timerOpen || running !== null);
  let secs = $derived(running ? nursingSeconds(running, clock.now) : { left: 0, right: 0, total: 0 });
  let askStillNursing = $derived(
    running !== null &&
      clock.now.getTime() - new Date(running.startTime).getTime() > STILL_NURSING_AFTER_MS &&
      clock.now.getTime() > snoozedUntil,
  );

  let lastDetail = $derived.by(() => {
    if (!last) return "";
    const when = formatTime(last.endTime ?? last.startTime);
    if (last.kind === "bottle") return `${feedTitle(last, appState.containers)} · ${when}`;
    const s = nursingSeconds(last);
    const parts: string[] = [];
    if (s.left > 0) parts.push(`L ${minutesLabel(s.left)}`);
    if (s.right > 0) parts.push(`R ${minutesLabel(s.right)}`);
    if (last.firstSide === "right") parts.reverse();
    return [feedTitle(last), parts.join(", "), when].filter(Boolean).join(" · ");
  });

  async function tapSide(side: Side) {
    if (!child || busy) return;
    busy = true;
    if (running) await tapNursingSide(running.id, side);
    else await startNursing(child.id, side, appState.deviceCaregiverId);
    timerOpen = false;
    note.clear();
    await appState.changed(child.id);
    busy = false;
  }

  async function done() {
    if (!child || !running || busy) return;
    busy = true;
    await finishNursing(running.id);
    await appState.changed(child.id);
    busy = false;
  }

  async function cancel() {
    if (!child) return;
    if (running) {
      const id = running.id;
      await setFeedDeleted(id, true);
      note.show({ text: "Timer cancelled. Nothing was saved.", id, kind: "cancelled" });
      await appState.changed(child.id);
    }
    timerOpen = false;
  }

  async function logTen() {
    if (!child || busy) return;
    busy = true;
    const feed = await logQuickNursing(child.id, appState.deviceCaregiverId, 10);
    timerOpen = false;
    note.show({ text: `Saved 10 min of nursing, ended ${formatTime(feed.endTime!)}`, id: feed.id, kind: "quick" });
    await appState.changed(child.id);
    busy = false;
  }

  async function setSides(sides: Side | "both") {
    if (!note.current || !child) return;
    await setNursingSides(note.current.id, sides);
    await appState.changed(child.id);
  }

  async function undo() {
    const n = note.current;
    if (!n || !child) return;
    // Undoing a quick log removes it; undoing a cancel brings the timer back.
    await setFeedDeleted(n.id, n.kind === "quick");
    note.clear();
    await appState.changed(child.id);
  }

  async function editNoted() {
    if (!note.current) return;
    const feed = await db.feeds.get(note.current.id);
    if (feed) ui.open({ type: "editFeed", feed });
  }

  // "It ended earlier": pick the real end time, then save.
  let pickingEnd = $state(false);
  let endAt = $state(new Date().toISOString());
  let endError = $state("");

  async function endedEarlier() {
    if (!running || !child) return;
    const end = new Date(endAt);
    if (end <= new Date(running.startTime)) return void (endError = "That is before the feed started.");
    if (end > new Date()) return void (endError = "That time is in the future.");
    endError = "";
    pickingEnd = false;
    await finishNursing(running.id, end.toISOString());
    await appState.changed(child.id);
  }

  function sideLabel(feed: Feed | null, side: Side): string {
    const name = side === "left" ? "Left" : "Right";
    return feed?.activeSide === side ? `${name} · running` : name;
  }
</script>

{#if child}
  <section class="card feed" aria-label="Feeds">
    {#if showTimer}
      <div class="chead">
        <div class="badge"><Icon name="timer" /></div>
        <div class="ct">
          {#if running}
            <div class="ctitle serif">Nursing · {formatClock(secs.total)} total</div>
            <div class="cdetail">
              {running.activeSide ? "Started" : "Paused · started"}
              {formatTime(running.startTime)}
            </div>
          {:else}
            <div class="ctitle serif">Nursing</div>
            <div class="cdetail">
              {lastNursing?.firstSide ? `Last feed started on the ${lastNursing.firstSide}` : "Tap a side to start timing"}
            </div>
          {/if}
        </div>
      </div>

      <div class="sides">
        {#each ["left", "right"] as const as side (side)}
          <button class="side" class:on={running?.activeSide === side} disabled={busy} onclick={() => tapSide(side)}>
            <span class="l">{sideLabel(running, side)}</span>
            <span class="v serif">{formatClock(secs[side])}</span>
          </button>
        {/each}
      </div>

      <div class="row tight">
        <button class="btn fixed" onclick={cancel}>Cancel</button>
        {#if running}
          <button class="btn solid" disabled={busy} onclick={done}>Done</button>
        {:else}
          <button class="btn" disabled={busy} onclick={logTen}>Log 10 min</button>
        {/if}
      </div>

      {#if askStillNursing && running}
        <div class="note" role="status">
          <div class="nt">Still nursing? This timer started at {formatTime(running.startTime)}.</div>
          <div class="nchips">
            <button class="nchip" onclick={() => (snoozedUntil = Date.now() + SNOOZE_MS)}>Still nursing</button>
            <button class="nchip" onclick={() => (pickingEnd = true)}>It ended earlier</button>
          </div>
          {#if pickingEnd}
            <div class="endrow">
              <span>Ended at</span>
              <TimeChip value={endAt} label="When the feed ended" onChange={(v) => (endAt = v)} />
              <button class="nchip end" onclick={endedEarlier}>Save</button>
            </div>
            {#if endError}<p class="error" role="alert">{endError}</p>{/if}
          {/if}
        </div>
      {:else}
        <p class="hint">
          {running ? "Tap a side to switch to it or pause." : "Feed already over? Use Log 10 min."}
        </p>
      {/if}
    {:else}
      <div class="chead">
        <div class="badge"><Icon name="bottle" /></div>
        <div class="ct">
          {#if last}
            <div class="ctitle serif">Fed {agoText(last.endTime ?? last.startTime, clock.now)}</div>
            <div class="cdetail">{lastDetail}</div>
          {:else}
            <div class="ctitle serif">No feeds logged yet</div>
          {/if}
        </div>
      </div>
      <div class="row">
        <button class="btn" onclick={() => (timerOpen = true)}><Icon name="timer" />Nurse</button>
        <button class="btn" onclick={() => ui.open({ type: "bottle" })}><Icon name="bottle" />Bottle</button>
      </div>
    {/if}

    {#if note.current}
      <div class="note" role="status">
        <div class="nt">{note.current.text}</div>
        <div class="nchips">
          {#if note.current.kind === "quick"}
            <button class="nchip" onclick={() => setSides("left")}>Left</button>
            <button class="nchip" onclick={() => setSides("right")}>Right</button>
            <button class="nchip" onclick={() => setSides("both")}>Both</button>
            <button class="nchip" onclick={editNoted}>Edit</button>
          {/if}
          <button class="nchip end" onclick={undo}>Undo</button>
        </div>
      </div>
    {/if}
  </section>
{/if}

<style>
  .sides {
    display: flex;
    gap: 8px;
    margin-top: 14px;
  }
  .side {
    flex: 1;
    height: 76px;
    border-radius: 18px;
    background: var(--btn);
    color: var(--d);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
  }
  .side .l {
    font-size: 14px;
    font-weight: 650;
  }
  .side .v {
    font-size: 24px;
  }
  /* The side that is counting gets an outline; Done is the only filled button. */
  .side.on {
    box-shadow: inset 0 0 0 2.5px var(--d);
  }
  .row.tight {
    margin-top: 8px;
  }
  .endrow {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    font-size: 14px;
    color: var(--muted);
  }
  .error {
    margin-top: 8px;
  }
</style>
