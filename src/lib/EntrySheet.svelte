<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import TimeChip from "./TimeChip.svelte";
  import Stepper from "./Stepper.svelte";
  import { appState } from "./appState.svelte";
  import { ui, type EntryKind } from "./ui.svelte";
  import { dayKey, dayStart } from "./days";
  import { formatDayTitle, oz } from "./format";
  import { compactRange } from "./describe";
  import {
    addPastSleepSession,
    updateSleepSession,
    softDeleteSession,
    undoDeleteSession,
    addPastNursing,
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
  } = $props();

  // Read once on purpose: this sheet is created fresh every time it opens.
  const { kind: initialKind, dateKey, session = null, feed = null, diaper = null, focusNote = false } = untrack(() => ({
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

  // Nursing (and the time of a bottle being edited)
  const QUICK_MINUTES = [5, 10, 15, 20, 25, 30];
  const SIDES: { id: Side; name: string }[] = [
    { id: "left", name: "Left" },
    { id: "right", name: "Right" },
  ];
  const sides = feed && feed.kind === "nursing" ? nursingSeconds(feed) : { left: 0, right: 0 };
  let minutes = $state({ left: Math.round(sides.left / 60), right: Math.round(sides.right / 60) });
  let firstSide = $state<Side | null>(feed?.firstSide ?? null);
  const nursingRunning = feed !== null && feed.kind === "nursing" && feed.endTime === null;
  // The one time field holds either end of the feed. A feed added to today has usually
  // just ended, so it starts as "Ended, now" and the start is worked out from the minutes.
  let anchor = $state<"start" | "end">(!editing && dateKey === dayKey() ? "end" : "start");
  let feedTime = $state(feed?.startTime ?? base.toISOString());
  const shift = (iso: string, mins: number) => new Date(new Date(iso).getTime() + mins * 60000).toISOString();
  let totalMin = $derived(minutes.left + minutes.right);
  let feedStart = $derived(anchor === "start" ? feedTime : shift(feedTime, -totalMin));
  let feedEnd = $derived(shift(feedStart, totalMin));
  /** The side the feed started on: only a real choice when both sides have time. */
  let startedOn = $derived<Side | null>(
    minutes.left > 0 && minutes.right > 0 ? firstSide : minutes.left > 0 ? "left" : minutes.right > 0 ? "right" : null,
  );

  function setAnchor(next: "start" | "end") {
    if (next === anchor) return;
    // Keep the same feed on screen; only which end of it is being edited changes.
    feedTime = next === "end" ? feedEnd : feedStart;
    anchor = next;
  }

  function setMinutes(side: Side, value: number) {
    const other = side === "left" ? "right" : "left";
    // The side given time first is taken as the starting side; "First side" can correct it.
    if (value > 0 && minutes[other] === 0) firstSide = side;
    minutes[side] = value;
  }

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

  const KINDS: { id: EntryKind; label: string; tone: string }[] = [
    { id: "sleep", label: "Sleep", tone: "sleep" },
    ...(child?.trackFeeds
      ? ([
          { id: "nursing", label: "Nursing", tone: "feed" },
          { id: "bottle", label: "Bottle", tone: "feed" },
        ] as const)
      : []),
    ...(child?.trackDiapers ? ([{ id: "diaper", label: "Diaper", tone: "diaper" }] as const) : []),
  ];

  let tone = $derived(kind === "sleep" ? "sleep" : kind === "diaper" ? "diaper" : "feed");

  let title = $derived.by(() => {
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
      ui.open({ type: "bottle", time: base.toISOString() });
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
      if (nursingRunning && feed) {
        if (new Date(feedTime).getTime() > now) return void (error = "That time is in the future.");
        saving = true;
        await updateFeed(feed.id, { startTime: feedTime, note: note.trim() || null });
      } else {
        if (totalMin <= 0) return void (error = "Choose how many minutes on at least one side.");
        if (new Date(feedStart).getTime() > now) return void (error = "That time is in the future.");
        // A minute's grace, so "ended now" still saves if the sheet sat open for a moment.
        if (new Date(feedEnd).getTime() > now + 60000) {
          return void (error = "That would end in the future. Check the time or the minutes.");
        }
        saving = true;
        if (feed) {
          await updateFeed(feed.id, {
            startTime: feedStart,
            endTime: feedEnd,
            leftSeconds: minutes.left * 60,
            rightSeconds: minutes.right * 60,
            firstSide: startedOn,
            note: note.trim() || null,
          });
        } else {
          const created = await addPastNursing(child.id, who, feedStart, minutes.left, minutes.right, startedOn);
          if (note.trim()) await updateFeed(created.id, { note: note.trim() });
        }
      }
    } else if (kind === "bottle" && feed) {
      if (new Date(feedTime).getTime() > now) return void (error = "That time is in the future.");
      saving = true;
      await updateFeed(feed.id, { startTime: feedTime, endTime: feedTime, amountOz: amount, note: note.trim() || null });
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

  {#if !editing && KINDS.length > 1}
    <div class="tchips">
      {#each KINDS as k (k.id)}
        <button class="tchip {k.tone}" aria-pressed={kind === k.id} onclick={() => pickKind(k.id)}>{k.label}</button>
      {/each}
    </div>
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
    {#if nursingRunning}
      <div class="set">
        <div>Started</div>
        <TimeChip value={feedTime} label="Started" withDate onChange={(v) => (feedTime = v)} />
      </div>
      <div class="set"><div>Sides</div><span class="v">Timer still running</span></div>
    {:else}
      <div class="set timerow">
        <div class="seg sm" role="group" aria-label="Which time to enter">
          <button aria-pressed={anchor === "start"} onclick={() => setAnchor("start")}>Started</button>
          <button aria-pressed={anchor === "end"} onclick={() => setAnchor("end")}>Ended</button>
        </div>
        <TimeChip
          value={feedTime}
          label={anchor === "start" ? "Started" : "Ended"}
          withDate={editing || dateKey !== dayKey()}
          onChange={(v) => (feedTime = v)}
        />
      </div>
      {#each SIDES as side (side.id)}
        <div class="sideblock">
          <div class="set">
            <div>{side.name} side</div>
            <Stepper
              mini
              label="{side.id} side minutes"
              value={minutes[side.id]}
              max={120}
              text="{minutes[side.id]} min"
              onChange={(v) => setMinutes(side.id, v)}
            />
          </div>
          <div class="mchips" role="group" aria-label="{side.name} side, quick minutes">
            {#each QUICK_MINUTES as m (m)}
              <button
                class="tchip feed"
                aria-label="{side.name} side, {m} minutes"
                aria-pressed={minutes[side.id] === m}
                onclick={() => setMinutes(side.id, minutes[side.id] === m ? 0 : m)}>{m}</button
              >
            {/each}
          </div>
        </div>
      {/each}
      {#if minutes.left > 0 && minutes.right > 0}
        <div class="set">
          <div>First side</div>
          <div class="seg sm" role="group" aria-label="Side the feed started on">
            <button aria-pressed={firstSide === "left"} onclick={() => (firstSide = "left")}>Left</button>
            <button aria-pressed={firstSide === "right"} onclick={() => (firstSide = "right")}>Right</button>
          </div>
        </div>
      {/if}
      {#if totalMin > 0}
        <p class="range">{compactRange(feedStart, feedEnd)}</p>
      {/if}
    {/if}
  {:else if kind === "bottle"}
    <div class="set">
      <div>Time</div>
      <TimeChip value={feedTime} label="Time" withDate onChange={(v) => (feedTime = v)} />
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
  /* When a date is shown too, the fields drop to their own line instead of running off the sheet. */
  .timerow {
    flex-wrap: wrap;
    row-gap: 8px;
  }
  .timerow :global(.when) {
    margin-left: auto;
  }
  /* A side's row and its quick-minute buttons read as one block. */
  .sideblock {
    border-bottom: 1px solid var(--line);
    padding-bottom: 12px;
  }
  .sideblock .set {
    border-bottom: 0;
  }
  .mchips {
    display: flex;
    gap: 6px;
  }
  .mchips .tchip {
    height: 40px;
    font-size: 15px;
  }
  .range {
    margin-top: 12px;
    font-size: 14px;
    color: var(--muted);
    text-align: center;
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
