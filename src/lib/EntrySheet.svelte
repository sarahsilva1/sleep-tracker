<script lang="ts">
  import { untrack } from "svelte";
  import Sheet from "./Sheet.svelte";
  import TimeChip from "./TimeChip.svelte";
  import Stepper from "./Stepper.svelte";
  import { appState } from "./appState.svelte";
  import { ui, type EntryKind } from "./ui.svelte";
  import { dayKey, dayStart } from "./days";
  import { formatDayTitle, oz } from "./format";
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
  import type { SleepSession, Feed, Diaper } from "./types";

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

  // Nursing
  const sides = feed && feed.kind === "nursing" ? nursingSeconds(feed) : { left: 600, right: 480 };
  let feedStart = $state(feed?.startTime ?? new Date(base.getTime() - 18 * 60000).toISOString());
  let leftMin = $state(Math.round(sides.left / 60));
  let rightMin = $state(Math.round(sides.right / 60));
  const nursingRunning = feed !== null && feed.kind === "nursing" && feed.endTime === null;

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
    if (!editing) return `Add to ${formatDayTitle(dateKey)}`;
    if (kind === "sleep") return "Edit sleep";
    if (kind === "nursing") return "Edit nursing";
    if (kind === "bottle") return "Edit bottle";
    return "Edit diaper";
  });

  let saveLabel = $derived.by(() => {
    if (editing) return "Save";
    if (kind === "sleep") return "Add sleep";
    if (kind === "nursing") return `Add ${leftMin + rightMin} min of nursing`;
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
      if (new Date(feedStart).getTime() > now) return void (error = "That time is in the future.");
      if (!nursingRunning && leftMin + rightMin <= 0) return void (error = "Add some time on at least one side.");
      saving = true;
      if (feed) {
        if (nursingRunning) {
          await updateFeed(feed.id, { startTime: feedStart, note: note.trim() || null });
        } else {
          const end = new Date(new Date(feedStart).getTime() + (leftMin + rightMin) * 60000).toISOString();
          await updateFeed(feed.id, {
            startTime: feedStart,
            endTime: end,
            leftSeconds: leftMin * 60,
            rightSeconds: rightMin * 60,
            firstSide: leftMin > 0 && feed.firstSide !== "right" ? "left" : rightMin > 0 ? "right" : "left",
            note: note.trim() || null,
          });
        }
      } else {
        await addPastNursing(child.id, who, feedStart, leftMin, rightMin);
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

  {#if !editing && KINDS.length > 1}
    <div class="tchips">
      {#each KINDS as k (k.id)}
        <button class="tchip {k.tone}" aria-pressed={kind === k.id} onclick={() => pickKind(k.id)}>{k.label}</button>
      {/each}
    </div>
  {/if}

  {#if kind === "sleep"}
    <div class="set">
      <div>Fell asleep</div>
      <TimeChip value={sleepStart} label="Fell asleep" contextDay={dateKey} onChange={(v) => (sleepStart = v)} />
    </div>
    <div class="set">
      <div>Woke up</div>
      {#if stillAsleep}
        <span class="v">Still asleep</span>
      {:else}
        <TimeChip value={sleepEnd} label="Woke up" contextDay={dateKey} onChange={(v) => (sleepEnd = v)} />
      {/if}
    </div>
  {:else if kind === "nursing"}
    <div class="set">
      <div>Started</div>
      <TimeChip value={feedStart} label="Started" contextDay={dateKey} onChange={(v) => (feedStart = v)} />
    </div>
    {#if nursingRunning}
      <div class="set"><div>Sides</div><span class="v">Timer still running</span></div>
    {:else}
      <div class="set">
        <div>Left side</div>
        <Stepper mini label="left side minutes" value={leftMin} max={120} text="{leftMin} min" onChange={(v) => (leftMin = v)} />
      </div>
      <div class="set">
        <div>Right side</div>
        <Stepper mini label="right side minutes" value={rightMin} max={120} text="{rightMin} min" onChange={(v) => (rightMin = v)} />
      </div>
    {/if}
  {:else if kind === "bottle"}
    <div class="set">
      <div>Time</div>
      <TimeChip value={feedStart} label="Time" contextDay={dateKey} onChange={(v) => (feedStart = v)} />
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
      <TimeChip value={diaperTime} label="Time" contextDay={dateKey} onChange={(v) => (diaperTime = v)} />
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
