<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import TimeChip from "./TimeChip.svelte";
  import Stepper from "./Stepper.svelte";
  import KindChips from "./KindChips.svelte";
  import { appState } from "./appState.svelte";
  import { ui, type EntryKind } from "./ui.svelte";
  import { dayKey, dayStart } from "./days";
  import { formatDayTitle, formatTime, oz } from "./format";
  import {
    addPastSleepSession,
    updateSleepSession,
    softDeleteSession,
    undoDeleteSession,
    addPastNursing,
    setNursingStart,
    updateFeed,
    setFeedDeleted,
    logDiaper,
    updateDiaper,
    setDiaperDeleted,
    nursingSeconds,
  } from "./db";
  import type { SleepSession, Feed, Diaper, Side } from "./types";

  let props: {
    kind: EntryKind;
    dateKey: string;
    session?: SleepSession | null;
    feed?: Feed | null;
    diaper?: Diaper | null;
    focusNote?: boolean;
    only?: boolean;
  } = $props();

  // Read once on purpose: this sheet is created fresh every time it opens.
  const { kind: initialKind, dateKey, session = null, feed = null, diaper = null, focusNote = false, only = false } = untrack(() => ({
    ...props,
  }));

  const editing = session !== null || feed !== null || diaper !== null;
  const child = appState.selectedChild;

  // A sensible starting time: now when adding to today, midday for a past day.
  function defaultMoment(): Date {
    if (dateKey === dayKey()) return new Date();
    const d = dayStart(dateKey);
    d.setHours(12);
    return d;
  }
  const base = defaultMoment();

  let kind = $state<EntryKind>(initialKind);
  let error = $state("");
  let saving = $state(false);

  // Sleep
  let sleepStart = $state(session?.startTime ?? new Date(base.getTime() - 60 * 60000).toISOString());
  let sleepEnd = $state(session ? (session.endTime ?? "") : base.toISOString());
  const stillAsleep = session !== null && session.endTime === null;

  // Nursing (feedStart is also the time of a bottle being edited)
  const nursingRunning = feed !== null && feed.kind === "nursing" && feed.endTime === null;
  const shift = (iso: string, mins: number) => new Date(new Date(iso).getTime() + mins * 60000).toISOString();
  // A new feed starts as the 15 minutes up to now (or up to midday on a past day), on whole minutes.
  const baseMinute = new Date(Math.floor(base.getTime() / 60000) * 60000).toISOString();
  let feedStart = $state(feed?.startTime ?? shift(baseMinute, -15));
  let feedEnd = $state(feed?.endTime ?? baseMinute);
  let spanMin = $derived(Math.round((new Date(feedEnd).getTime() - new Date(feedStart).getTime()) / 60000));

  const was = feed && feed.kind === "nursing" ? nursingSeconds(feed) : { left: 0, right: 0 };
  const wasMin = { left: Math.round(was.left / 60), right: Math.round(was.right / 60) };
  const wasTotal = wasMin.left + wasMin.right;
  // A feed with a pause in it nursed for less than its start-to-end length, so the nursing
  // time is its own number. Without a pause it simply follows the start and end.
  let followsSpan = $state(untrack(() => wasTotal === 0 || spanMin - wasTotal <= 1));
  let nursedMin = $state(wasTotal);
  let totalMin = $derived(followsSpan ? Math.max(0, spanMin) : Math.min(nursedMin, Math.max(0, spanMin)));
  let pausedMin = $derived(Math.max(0, spanMin - totalMin));
  /** The left side's share of the feed, 0 to 1. Kept as a share so it survives a change of times. */
  let share = $state(wasTotal > 0 ? wasMin.left / wasTotal : 0.5);
  let leftMin = $derived(Math.round(totalMin * share));
  let rightMin = $derived(totalMin - leftMin);
  /** Whether the times or the split were changed; an untouched edit leaves the timed seconds alone. */
  let timingTouched = $state(false);

  /** For a running timer: what moving its start does to the side times. */
  let startShiftText = $derived.by(() => {
    if (!nursingRunning || !feed) return "";
    const mins = Math.round((new Date(feed.startTime).getTime() - new Date(feedStart).getTime()) / 60000);
    if (mins === 0) return "";
    const side = feed.firstSide ?? feed.activeSide ?? "left";
    return mins > 0
      ? `Adds ${mins} min to the ${side} side, where this feed started.`
      : `Takes ${-mins} min off the ${side} side, where this feed started.`;
  });

  function setFeedTime(which: "start" | "end", iso: string) {
    if (which === "start") feedStart = iso;
    else feedEnd = iso;
    timingTouched = true;
  }

  function setNursed(minutes: number) {
    nursedMin = minutes;
    // Back up to the full length means there is no pause any more.
    followsSpan = minutes >= spanMin;
    timingTouched = true;
  }

  function setSplit(e: Event) {
    if (totalMin <= 0) return;
    share = Number((e.target as HTMLInputElement).value) / totalMin;
    timingTouched = true;
  }

  // No side is assumed for a new feed: a guess that goes unnoticed would be saved as fact.
  let firstSide = $state<Side | null>(feed?.firstSide ?? null);
  /** The side the feed started on: only a real choice when both sides have time. */
  let startedOn = $derived<Side | null>(
    leftMin > 0 && rightMin > 0 ? firstSide : leftMin > 0 ? "left" : rightMin > 0 ? "right" : null,
  );

  // Bottle (editing an existing one; new bottles go through the bottle sheet)
  let amount = $state(feed?.amountOz ?? 3);
  const bag = feed?.containerId ? appState.containers.find((c) => c.id === feed.containerId) : null;
  // A pumped bottle can't take more than its bag holds (what's left plus what this bottle already took).
  const maxAmount = bag ? bag.amountOz + (feed?.amountOz ?? 0) : 12;

  // Diaper
  let diaperTime = $state(diaper?.time ?? base.toISOString());
  let diaperKind = $state<Diaper["kind"]>(diaper?.kind ?? "wet");

  const initialNote = feed?.note ?? diaper?.note ?? "";
  let note = $state(initialNote);
  let showNote = $state(focusNote || initialNote !== "");

  let tone = $derived(kind === "sleep" ? "sleep" : kind === "diaper" ? "diaper" : "feed");

  let title = $derived.by(() => {
    if (only && kind === "nursing") return "Log a past feed";
    if (!editing) return `Add to ${dateKey === dayKey() ? "today" : formatDayTitle(dateKey)}`;
    if (kind === "sleep") return "Edit sleep";
    if (kind === "nursing") return "Edit nursing";
    if (kind === "bottle") return "Edit bottle";
    return "Edit diaper";
  });

  let saveLabel = $derived.by(() => {
    if (editing) return "Save";
    if (kind === "sleep") return "Add sleep";
    if (kind === "nursing") return totalMin > 0 ? `Add ${totalMin} min of nursing` : "Add nursing";
    if (kind === "diaper") return `Add ${diaperKind} diaper`;
    return "Next";
  });

  function pickKind(next: EntryKind) {
    error = "";
    if (next === "bottle") {
      // Bottles have their own sheet (bag choice, leftovers); hand over with the same time.
      // It keeps this row of kinds, so the way back is the same tap as the way there.
      ui.open({ type: "bottle", time: base.toISOString(), addTo: dateKey });
      return;
    }
    kind = next;
  }

  async function save() {
    if (!child || saving) return;
    error = "";
    const now = Date.now();
    const who = appState.deviceCaregiverId;

    if (kind === "sleep") {
      const start = new Date(sleepStart).getTime();
      const end = stillAsleep ? null : new Date(sleepEnd).getTime();
      if (start > now || (end !== null && end > now)) return void (error = "That time is in the future.");
      if (end !== null && end <= start) return void (error = "The end needs to be after the start.");
      saving = true;
      if (session) {
        await updateSleepSession(session.id, { startTime: sleepStart, ...(stillAsleep ? {} : { endTime: sleepEnd }) });
      } else {
        await addPastSleepSession(child.id, who, sleepStart, sleepEnd);
      }
    } else if (kind === "nursing") {
      const start = new Date(feedStart).getTime();
      if (nursingRunning && feed) {
        if (start > now) return void (error = "That time is in the future.");
        saving = true;
        // The timer follows the new start: the difference goes to the side the feed started on.
        if (feedStart !== feed.startTime) await setNursingStart(feed.id, feedStart);
        if ((note.trim() || null) !== feed.note) await updateFeed(feed.id, { note: note.trim() || null });
      } else {
        const end = new Date(feedEnd).getTime();
        // A minute's grace, so "ended now" still saves if the sheet sat open for a moment.
        if (start > now || end > now + 60000) return void (error = "That time is in the future.");
        if (end <= start) return void (error = "The end needs to be after the start.");
        if (spanMin > 240) return void (error = "That is over 4 hours long. Check the times.");
        if (totalMin <= 0) return void (error = "The feed needs to be at least a minute long.");
        saving = true;
        if (feed) {
          await updateFeed(feed.id, {
            ...(timingTouched
              ? { startTime: feedStart, endTime: feedEnd, leftSeconds: leftMin * 60, rightSeconds: rightMin * 60 }
              : {}),
            firstSide: startedOn,
            note: note.trim() || null,
          });
        } else {
          const created = await addPastNursing(child.id, who, feedStart, leftMin, rightMin, startedOn, feedEnd);
          if (note.trim()) await updateFeed(created.id, { note: note.trim() });
          // Logged from Today's "Log a past feed": the feed card offers Edit and Undo for a moment.
          if (only) {
            const text = `Saved ${totalMin} min of nursing · ended ${formatTime(feedEnd)}`;
            ui.savedFeed = { id: created.id, childId: child.id, text, at: Date.now() };
          }
        }
      }
    } else if (kind === "bottle" && feed) {
      if (new Date(feedStart).getTime() > now) return void (error = "That time is in the future.");
      saving = true;
      await updateFeed(feed.id, { startTime: feedStart, endTime: feedStart, amountOz: amount, note: note.trim() || null });
    } else if (kind === "diaper") {
      if (new Date(diaperTime).getTime() > now) return void (error = "That time is in the future.");
      saving = true;
      if (diaper) {
        await updateDiaper(diaper.id, { time: diaperTime, kind: diaperKind, note: note.trim() || null });
      } else {
        const created = await logDiaper(child.id, diaperKind, who, diaperTime);
        if (note.trim()) await updateDiaper(created.id, { note: note.trim() });
      }
    }
    await appState.changed(child.id);
    ui.close();
  }

  async function remove() {
    if (!child) return;
    const childId = child.id;
    const back = async (restore: () => Promise<void>) => {
      await restore();
      await appState.changed(childId);
    };
    if (session) {
      const id = session.id;
      await softDeleteSession(id);
      ui.offerUndo("Deleted a sleep", () => back(() => undoDeleteSession(id)));
    }
    if (feed) {
      const id = feed.id;
      await setFeedDeleted(id, true);
      ui.offerUndo(feed.kind === "bottle" ? "Deleted a bottle" : "Deleted a nursing session", () =>
        back(() => setFeedDeleted(id, false)),
      );
    }
    if (diaper) {
      const id = diaper.id;
      await setDiaperDeleted(id, true);
      ui.offerUndo("Deleted a diaper", () => back(() => setDiaperDeleted(id, false)));
    }
    await appState.changed(childId);
    ui.close();
  }
</script>

<Sheet onClose={() => ui.close()}>
  <div class="serif head">{title}</div>

  {#if !editing && !only}
    <KindChips {kind} onPick={pickKind} />
  {/if}

  {#if kind === "sleep"}
    <div class="set">
      <div>Start</div>
      <TimeChip value={sleepStart} label="Start" withDate onChange={(v) => (sleepStart = v)} />
    </div>
    <div class="set">
      <div>End</div>
      {#if stillAsleep}
        <span class="v">Still asleep</span>
      {:else}
        <TimeChip value={sleepEnd} label="End" withDate onChange={(v) => (sleepEnd = v)} />
      {/if}
    </div>
  {:else if kind === "nursing"}
    {@const showDate = editing || dateKey !== dayKey()}
    <div class="set">
      <div>Started</div>
      <TimeChip
        value={feedStart}
        label="Started"
        withDate={showDate}
        onChange={(v) => (nursingRunning ? (feedStart = v) : setFeedTime("start", v))}
      />
    </div>
    {#if nursingRunning}
      <div class="set"><div>Sides</div><span class="v">Timer still running</span></div>
      {#if startShiftText}<p class="hint">{startShiftText}</p>{/if}
    {:else}
      <div class="set">
        <div>Ended</div>
        <TimeChip value={feedEnd} label="Ended" withDate={showDate} onChange={(v) => setFeedTime("end", v)} />
      </div>
      <div class="split feed">
        {#if spanMin <= 0}
          <p class="splitlab">The end needs to be after the start.</p>
        {:else}
          <div class="nursed">
            <div>
              Nursing time
              {#if pausedMin > 0}<small>of {spanMin} min from start to end</small>{/if}
            </div>
            <Stepper
              mini
              label="nursing minutes"
              value={totalMin}
              min={1}
              max={spanMin}
              text="{totalMin} min"
              onChange={setNursed}
            />
          </div>
          <p class="splitlab">Split between sides</p>
          <div class="ends">
            <div><span>Left</span> <b class="serif">{leftMin} min</b></div>
            <div><b class="serif">{rightMin} min</b> <span>Right</span></div>
          </div>
          <input
            class="slider"
            type="range"
            min="0"
            max={totalMin}
            step="1"
            value={leftMin}
            style="--p: {totalMin > 0 ? (leftMin / totalMin) * 100 : 50}%"
            aria-label="Minutes on the left side"
            aria-valuetext="{leftMin} min left, {rightMin} min right"
            oninput={setSplit}
          />
        {/if}
      </div>
      <div class="set">
        <div>First side</div>
        <div class="seg sm" role="group" aria-label="Side the feed started on">
          {#each ["left", "right"] as const as side (side)}
            <button
              aria-pressed={startedOn === side}
              disabled={leftMin === 0 || rightMin === 0}
              onclick={() => (firstSide = firstSide === side ? null : side)}>{side === "left" ? "Left" : "Right"}</button
            >
          {/each}
        </div>
      </div>
    {/if}
  {:else if kind === "bottle"}
    <div class="set">
      <div>Time</div>
      <TimeChip value={feedStart} label="Time" withDate onChange={(v) => (feedStart = v)} />
    </div>
    <div class="lab">Amount drunk</div>
    <Stepper
      label="amount"
      value={amount}
      step={0.5}
      min={0.5}
      max={maxAmount}
      text={oz(amount)}
      sub={bag ? `from #${bag.number}` : feed?.milkType === "formula" ? "formula" : ""}
      onChange={(v) => (amount = v)}
    />
  {:else if kind === "diaper"}
    <div class="set">
      <div>Time</div>
      <TimeChip value={diaperTime} label="Time" withDate onChange={(v) => (diaperTime = v)} />
    </div>
    <div class="seg kindseg">
      <button aria-pressed={diaperKind === "wet"} onclick={() => (diaperKind = "wet")}>Wet</button>
      <button aria-pressed={diaperKind === "dirty"} onclick={() => (diaperKind = "dirty")}>Dirty</button>
    </div>
  {/if}

  {#if kind !== "sleep"}
    {#if showNote}
      <!-- svelte-ignore a11y_autofocus -->
      <textarea class="notebox" rows="2" placeholder="Note" bind:value={note} autofocus={focusNote}></textarea>
    {:else}
      <button class="link addnote" onclick={() => (showNote = true)}>Add a note</button>
    {/if}
  {/if}

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="row {tone}">
    <button class="btn plain fixed" onclick={() => ui.close()}>Cancel</button>
    <button class="btn solid" disabled={saving} onclick={save}>{saveLabel}</button>
  </div>
  {#if editing}
    <button class="btn danger del" onclick={remove}>Delete this entry</button>
  {/if}
</Sheet>

<style>
  .head {
    font-size: 22px;
    margin-bottom: 14px;
  }
  .kindseg {
    margin-top: 12px;
  }
  /* Dividing the feed between sides: the track is the whole feed, the thumb is where left ends. */
  .split {
    padding: 14px 0 12px;
    border-bottom: 1px solid var(--line);
  }
  .nursed {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 16px;
    padding-bottom: 12px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--line);
  }
  .nursed small {
    display: block;
    font-size: 13px;
    color: var(--muted);
    margin-top: 3px;
  }
  .splitlab {
    font-size: 14px;
    color: var(--muted);
  }
  .ends {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-top: 10px;
    font-size: 14px;
    color: var(--muted);
  }
  .ends b {
    font-size: 21px;
    font-weight: 500;
    color: var(--ink);
  }
  input.slider {
    -webkit-appearance: none;
    appearance: none;
    display: block;
    width: 100%;
    height: 44px;
    margin: 2px 0 0;
    padding: 0;
    border-radius: 0;
    background: transparent;
    touch-action: pan-y;
  }
  input.slider::-webkit-slider-runnable-track {
    height: 14px;
    border-radius: 7px;
    background: linear-gradient(to right, var(--d) 0 var(--p), var(--t) var(--p) 100%);
    box-shadow: inset 0 0 0 1.5px var(--d);
  }
  input.slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 34px;
    height: 34px;
    margin-top: -10px;
    border-radius: 50%;
    background: var(--card);
    border: 3px solid var(--d);
    box-shadow: 0 1px 4px rgba(60, 40, 20, 0.25);
  }
  input.slider::-moz-range-track {
    height: 14px;
    border-radius: 7px;
    background: linear-gradient(to right, var(--d) 0 var(--p), var(--t) var(--p) 100%);
    box-shadow: inset 0 0 0 1.5px var(--d);
  }
  input.slider::-moz-range-thumb {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--card);
    border: 3px solid var(--d);
    box-shadow: 0 1px 4px rgba(60, 40, 20, 0.25);
  }
  .seg button:disabled {
    opacity: 0.55;
  }
  .notebox {
    margin-top: 12px;
  }
  .addnote {
    display: inline-block;
    margin-top: 14px;
  }
  .error {
    margin-top: 12px;
  }
  .row {
    margin-top: 16px;
  }
  .del {
    width: 100%;
    margin-top: 8px;
    background: transparent;
  }
</style>
