<script lang="ts">
  import Icon from "./Icon.svelte";
  import { appState } from "./appState.svelte";
  import { clock } from "./clock.svelte";
  import { ui } from "./ui.svelte";
  import { SavedNote } from "./savedNote.svelte";
  import {
    startSleepSession,
    endSleepSession,
    getRunningSession,
    softDeleteSession,
    updateSleepSession,
    updateChild,
    db,
  } from "./db";
  import { requestSync } from "./sync";
  import { sleepLooksRegular, offerDismissed, dismissOffer } from "./regularity";
  import { predictWindDown, predictEstimatedWake, awakeInTheNight } from "./prediction";
  import { wakeWindowFor, wakeWindowLine, wakeWindowIsNear } from "./wakeWindow";
  import { formatDuration, formatTime } from "./format";

  let child = $derived(appState.selectedChild);
  let sessions = $derived(appState.selectedSessions);
  let running = $derived(sessions.find((s) => s.endTime === null) ?? null);
  let lastEnded = $derived(
    sessions
      .filter((s) => s.endTime !== null)
      .map((s) => s.endTime!)
      .sort()
      .at(-1) ?? null,
  );

  let busy = $state(false);
  const note = new SavedNote<{ text: string; sessionId: string; undo: "start" | "end" }>();

  let stateText = $derived.by(() => {
    if (running) return `Asleep for ${formatDuration((clock.now.getTime() - new Date(running.startTime).getTime()) / 60000)}`;
    if (lastEnded) return `Awake for ${formatDuration((clock.now.getTime() - new Date(lastEnded).getTime()) / 60000)}`;
    return "No sleep logged yet";
  });
  let sinceText = $derived(running ? `since ${formatTime(running.startTime)}` : lastEnded ? `since ${formatTime(lastEnded)}` : "");

  let windDown = $derived(
    child && child.predictionsEnabled && !running ? predictWindDown(child, sessions, clock.now) : null,
  );
  let wake = $derived(
    child && child.predictionsEnabled && running ? predictEstimatedWake(child, sessions, clock.now) : null,
  );

  // A quiet reminder of the usual time awake at this age, for babies without predictions.
  // It turns bolder within 15 minutes of the end of the range, and is left out during night wakings.
  let minute = $derived(Math.floor(clock.now.getTime() / 60000));
  let wakeWindow = $derived.by(() => {
    if (!child || running || !lastEnded) return null;
    const now = new Date(minute * 60000);
    const range = wakeWindowFor(child, now);
    if (!range || awakeInTheNight(child, sessions, now)) return null;
    const awakeMinutes = (now.getTime() - new Date(lastEnded).getTime()) / 60000;
    return { text: wakeWindowLine(range), near: wakeWindowIsNear(range, awakeMinutes) };
  });

  // One sentence either way: when the next sleep is likely, or when this one is likely to end.
  let hero = $derived.by(() => {
    if (windDown) {
      const past = windDown.predictedTime.getTime() < clock.now.getTime();
      return `Sleepy time ${past ? "was " : ""}near ${formatTime(windDown.predictedTime)}`;
    }
    if (wake) {
      const mid = new Date((wake.rangeStart.getTime() + wake.rangeEnd.getTime()) / 2);
      return `Likely to wake near ${formatTime(mid)}`;
    }
    return null;
  });
  let learning = $derived((windDown?.daysOfData ?? wake?.daysOfData ?? 3) < 3);

  // With predictions off, offer them once the last week of sleep looks steady enough to predict.
  let offerHidden = $state(false);
  let offerPredictions = $derived(
    child !== null &&
      !child.predictionsEnabled &&
      !offerHidden &&
      !offerDismissed(child.id, clock.now) &&
      sleepLooksRegular(sessions, clock.now),
  );

  async function turnOnPredictions() {
    if (!child) return;
    await updateChild(child.id, { predictionsEnabled: true });
    await appState.loadChildren();
    requestSync();
  }

  function notNow() {
    if (!child) return;
    dismissOffer(child.id);
    offerHidden = true;
  }

  async function toggle() {
    if (!child || busy) return;
    busy = true;
    const childId = child.id;
    const open = await getRunningSession(childId);
    if (open) {
      const end = new Date();
      await endSleepSession(open.id, end.toISOString());
      const mins = (end.getTime() - new Date(open.startTime).getTime()) / 60000;
      note.show({ text: `Woke up at ${formatTime(end)} · slept ${formatDuration(mins)}`, sessionId: open.id, undo: "end" });
    } else {
      const s = await startSleepSession(childId, appState.deviceCaregiverId);
      note.show({ text: `Asleep since ${formatTime(s.startTime)}`, sessionId: s.id, undo: "start" });
    }
    await appState.changed(childId);
    busy = false;
  }

  async function undo() {
    const n = note.current;
    if (!n || !child) return;
    if (n.undo === "start") await softDeleteSession(n.sessionId);
    else await updateSleepSession(n.sessionId, { endTime: null });
    note.clear();
    await appState.changed(child.id);
  }

  async function changeTime() {
    const n = note.current;
    if (!n) return;
    const session = await db.sessions.get(n.sessionId);
    if (session) ui.open({ type: "editSleep", session });
  }
</script>

{#if child}
  <section class="card sleep" aria-label="Sleep">
    <!-- The same header with or without predictions, matching the feed and diaper cards. -->
    <div class="chead">
      <div class="badge"><Icon name="moon" /></div>
      <div class="ct">
        <div class="ctitle serif">{stateText}</div>
        {#if running}
          <button class="cdetail tap" onclick={() => ui.open({ type: "editSleep", session: running! })}>{sinceText}</button>
        {:else if sinceText}
          <div class="cdetail">{sinceText}</div>
        {/if}
      </div>
    </div>
    {#if hero}
      <div class="hero serif">{hero}</div>
      {#if learning}
        <p class="hint learning">Still learning {child.name}'s rhythm. This sharpens as more sleeps are logged.</p>
      {/if}
    {/if}

    {#if wakeWindow}
      <p class="ww" class:near={wakeWindow.near}>{wakeWindow.text}</p>
    {/if}

    <div class="row" class:tight={hero !== null}>
      <button class="btn solid" disabled={busy} onclick={toggle}>{running ? "Log wake-up" : "Log Sleep"}</button>
    </div>

    {#if offerPredictions && !note.current}
      <div class="note" role="status">
        <div class="nt">{child.name}'s sleep is looking more regular. Turn on sleep predictions?</div>
        <div class="nchips">
          <button class="nchip" onclick={turnOnPredictions}>Turn on</button>
          <button class="nchip end" onclick={notNow}>Not now</button>
        </div>
      </div>
    {/if}

    {#if note.current}
      <div class="note" role="status">
        <div class="nt">{note.current.text}</div>
        <div class="nchips">
          <button class="nchip" onclick={changeTime}>Change time</button>
          <button class="nchip end" onclick={undo}>Undo</button>
        </div>
      </div>
    {/if}
  </section>
{/if}

<style>
  .row.tight {
    margin-top: 0;
  }
  .ww {
    margin-top: 10px;
    font-size: 14px;
    color: var(--muted);
  }
  /* Close to the end of the wake window (or past it): the same words, harder to miss. */
  .ww.near {
    color: var(--d);
    font-weight: 700;
  }
  .learning {
    margin: -6px 0 14px;
  }
</style>
