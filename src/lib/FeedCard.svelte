<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { SavedNote } from "./savedNote.svelte";
  import {
    startNursing,
    tapNursingSide,
    finishNursing,
    resumeNursing,
    setFeedDeleted,
    nursingSeconds,
  } from "./db";
  import { dayKey } from "./days";
  import TimeChip from "./TimeChip.svelte";
  import { agoText, formatClock, formatTime, minutesLabel } from "./format";
  import { feedTitle } from "./describe";
  import type { Feed, Side } from "./types";

  /** A timer left running this long gets a gentle "Still nursing?" check. */
  const STILL_NURSING_AFTER_MS = 45 * 60 * 1000;
  const SNOOZE_MS = 15 * 60 * 1000;
  /** A timer left paused this long asks whether the feed is still going, in case it was never unpaused. */
  const PAUSED_CHECK_AFTER_MS = 5 * 60 * 1000;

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
  /**
   * The note under the card after a feed is saved or a timer is cancelled. What Undo does:
   *  - "resume": a timer was ended; put it back exactly as it was.
   *  - "delete": a bottle or past feed was added from a sheet; remove it.
   *  - "restore": a timer was cancelled; bring it back.
   */
  type TimerState = Pick<Feed, "activeSide" | "activeSince" | "leftSeconds" | "rightSeconds">;
  type FeedNote =
    | { text: string; id: string; undo: "resume"; before: TimerState }
    | { text: string; id: string; undo: "delete" | "restore" };
  const note = new SavedNote<FeedNote>();
  const NOTE_MS = 12_000;

  // A bottle or past feed saved from a sheet opened on this screen.
  $effect(() => {
    const saved = ui.savedFeed;
    if (!saved) return;
    untrack(() => {
      const left = NOTE_MS - (Date.now() - saved.at);
      if (saved.childId === child?.id && left > 1000) note.show({ text: saved.text, id: saved.id, undo: "delete" }, left);
      ui.savedFeed = null;
    });
  });

  // If a timer is running (started here or on the other phone), the card shows it.
  let showTimer = $derived(timerOpen || running !== null);
  let secs = $derived(running ? nursingSeconds(running, clock.now) : { left: 0, right: 0, total: 0 });
  let askStillNursing = $derived(
    running !== null &&
      clock.now.getTime() - new Date(running.startTime).getTime() > STILL_NURSING_AFTER_MS &&
      clock.now.getTime() > snoozedUntil,
  );

  // Pausing is the last change made to a paused timer, so its "last changed" time is when the pause began.
  let pausedSince = $derived(running && running.activeSide === null ? new Date(running.updatedAt) : null);
  let askPaused = $derived(pausedSince !== null && clock.now.getTime() - pausedSince.getTime() >= PAUSED_CHECK_AFTER_MS);

  /** The feed was over when the timer was paused: end it then, not now. */
  async function endedAtPause() {
    if (pausedSince) await finish(pausedSince.toISOString());
  }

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

  /** Ends the timer (now, or at an earlier moment) and offers Edit and Undo for a few seconds. */
  async function finish(endTime?: string) {
    if (!child || !running || busy) return;
    busy = true;
    const { id, activeSide, activeSince, leftSeconds, rightSeconds } = running;
    const end = endTime ?? new Date().toISOString();
    const minutes = minutesLabel(nursingSeconds(running, new Date(end)).total);
    await finishNursing(id, end);
    note.show({
      text: `Nursed ${minutes} min · ended ${formatTime(end)}`,
      id,
      undo: "resume",
      before: { activeSide, activeSince, leftSeconds, rightSeconds },
    });
    await appState.changed(child.id);
    busy = false;
  }

  const done = () => finish();

  async function cancel() {
    if (!child) return;
    if (running) {
      const id = running.id;
      await setFeedDeleted(id, true);
      note.show({ text: "Timer cancelled. Nothing was saved.", id, undo: "restore" });
      await appState.changed(child.id);
    }
    timerOpen = false;
  }

  /** A feed that is already over: straight to the sheet for entering it, set to nursing, ended now. */
  function logPast() {
    timerOpen = false;
    note.clear();
    ui.open({ type: "add", kind: "nursing", dateKey: dayKey(), only: true });
  }

  async function undo() {
    const n = note.current;
    if (!n || !child) return;
    if (n.undo === "resume") await resumeNursing(n.id, n.before);
    else await setFeedDeleted(n.id, n.undo === "delete");
    note.clear();
    await appState.changed(child.id);
  }

  /** Opens the feed just saved in its edit sheet (times, sides, amount, note). */
  function editNoted() {
    const feed = feeds.find((f) => f.id === note.current?.id);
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
    await finish(end.toISOString());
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
            <!-- Tappable, like "since …" on the sleep card: opens the sheet for changing the start time. -->
            <button class="cdetail tap" onclick={() => ui.open({ type: "editFeed", feed: running! })}>
              {running.activeSide ? "Started" : "Paused · started"}
              {formatTime(running.startTime)}
            </button>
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
          <button class="btn" disabled={busy} onclick={logPast}>Log a past feed</button>
        {/if}
      </div>

      {#if askPaused && running && pausedSince}
        <div class="note" role="status">
          <div class="nt">Paused since {formatTime(pausedSince)}. Still nursing?</div>
          <div class="nchips">
            <button class="nchip" disabled={busy} onclick={() => tapSide("left")}>Left</button>
            <button class="nchip" disabled={busy} onclick={() => tapSide("right")}>Right</button>
            <button class="nchip end" disabled={busy} onclick={endedAtPause}>Ended at {formatTime(pausedSince)}</button>
          </div>
        </div>
      {:else if askStillNursing && running}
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
          {running ? "Tap a side to switch to it or pause." : "Feed already over? Log it as a past feed."}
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
          {#if note.current.undo !== "restore"}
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
