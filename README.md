# SweetSpot

A fast, ad-free PWA for tracking a baby's sleep, feeds, diapers and pumped
milk. Local-first, private, and built for up to four caregivers sharing up
to four children's data — no accounts, no ads, no clutter.

## What it does

- **Today**: one card per kind of entry, each in its own colour.
  - *Sleep*: one tap to log falling asleep or waking. With predictions on
    for a child, the card shows "Sleepy time near…" while awake and "Likely
    to wake near…" while asleep; with them off it shows only time awake or
    asleep. When a child's sleep starts looking regular, the card offers to
    turn predictions on. At night the wake estimate is the child's usual
    morning wake-up time, with a night counted as one unit however many
    times it was interrupted; for a nap it is the usual length of that nap.
  - *Wake window*: for a baby under one year old with predictions off, the
    sleep card carries a quiet line such as "Wake window at this age: 60–90
    min" while the baby is awake. In the last 15 minutes it becomes "Wake
    window ending soon", and after that "Past the usual wake window", each
    with a **Settling tips** button that opens a short list of ways to
    settle an overtired baby (also offered, quietly, during night wakings).
    The ranges are the ones sleep consultants' charts most often give (no
    health body publishes them), so each child's range can be changed, or
    the line switched off, in Settings.
  - *Sleep, compared with usual*: after 7 AM, a banner appears only when
    sleep so far today is well off the average by the same time of day over
    the previous week: a bit less (1h 30m behind), significantly less
    (2h 30m), a bit more (2h ahead) or significantly more (3h). It needs
    three earlier days to compare with, and **×** hides it for an hour on
    that device.
  - *Feeds*: **Nurse** opens a timer with a separate time for each side
    (tap a side to switch or pause). For a feed that is already over,
    **Log a past feed** takes its start and end times, the nursing time
    (less than start to end when there was a break), a slider that divides
    it between the sides, and which side came first. A timer left paused
    for 5 minutes asks whether the feed is still going, and one left
    running for 45 minutes asks whether it should have ended.
    **Bottle** logs pumped milk or formula.
  - *Diapers*: one-tap **Wet** or **Dirty**, with an optional note.
  - Each card shows a short note for a few seconds after an entry is saved,
    with a way to edit it and **Undo**. Undo after ending a nursing timer
    puts the timer back as it was.
- **History**: a week chart (swipe it sideways, or use the arrows, to
  change week), and a day view with either a top-to-bottom
  timeline (a lane each for sleep, feeds and diapers) or a newest-first
  list. Tap any entry to edit or delete it; **+** adds a past entry. A day
  always runs 12 AM to 12 AM.
- **Milk**: every pumped bag gets a number to write on it. The app tracks
  what is left in each bag and when it expires in the fridge, in the
  freezer, or once opened. The bottle sheet suggests the soonest-to-expire
  bag but logs nothing until the button naming the bag is tapped. Bags on
  their last fridge day get a "freeze or use today" prompt. A bag's amount
  and pumped time can be corrected with **Edit**; what was already fed
  from it stays fed.
- **Trends**: daily sleep, feeds and diapers over a week or a month.
- **Settings**: per-child predictions and which cards to show, how long
  milk keeps, backup, caregivers and sync.

The look follows the phone's light or dark setting.

## Stack

- Svelte 5 + TypeScript + Vite
- IndexedDB (via Dexie) as the local source of truth — works fully offline
- Supabase (Postgres + anonymous auth) for optional cross-device sync
- `vite-plugin-pwa` for the installable app shell + service worker
- Fraunces and Figtree (SIL Open Font License) bundled in `src/assets/fonts`

## Running locally

```sh
npm install
npm run dev
```

The app works with zero configuration — data stays on-device in IndexedDB.

```sh
npm run build   # type-checked production build to dist/
npm run check   # svelte-check + tsc only
npm test        # unit tests
```

The tests run against an in-memory IndexedDB and a fake cloud
(`src/lib/__tests__/fakeCloud.ts`), never the real database. They cover the
sync rules, the local database upgrade, milk expiry and bag bookkeeping,
the midnight day split, the nursing timer, the Huckleberry import,
duplicate clean-up, caregiver names, the predictions offer, the sleep
predictions, the wake window reminder and the sleep-compared-with-usual
banner.

## Deployment

Every push to the working branch is built and published to **two**
addresses:

- **Cloudflare Worker** with static assets (`wrangler.jsonc` points it at
  `dist/`), through Cloudflare's Git integration.
- **GitHub Pages** (`.github/workflows/deploy.yml`), served from
  `https://<owner>.github.io/sleep-tracker/`. It needs **Settings → Pages →
  Source: GitHub Actions** enabled on the repo.

A browser treats those two addresses as two separate apps: each keeps its
own copy of the data, even on the same phone, and each has to join the
family with its own sync code. Pick one address and use it on every device.

## iPhone app

The same app also runs inside a native iPhone shell ([Capacitor](https://capacitorjs.com)),
for installing through TestFlight. The Xcode project is in `ios/`; nothing in
it is needed for the web app.

- `npm run build:native` builds the web files into `dist-native/`: the same
  code, without the service worker and web manifest (the files are already
  on the phone, and updates arrive through TestFlight).
- `npm run ios:sync` does that and copies the result into the Xcode project.
  Run it after every change to the app before building in Xcode.
- `npm run ios:open` opens the project in Xcode (Mac only).

Building needs a Mac with Xcode and Node 24 or newer. The app's identifier
is `io.github.sarahsilva1.sweetspot` (in `capacitor.config.ts` and the Xcode
project); it has to match the App ID registered with Apple and cannot be
changed after the first upload. It supports iPhone in portrait, iOS 16 and
later. The icon is drawn in `design/app-icon.svg`.

Inside the iPhone app, exporting a backup or spreadsheet opens the share
sheet (Save to Files, AirDrop, Mail) instead of downloading. The app keeps
its own data, separate from either web address: bring existing data in
with a sync code or a backup file.

The **iOS build check** workflow (`.github/workflows/ios-build.yml`) builds
the app for the simulator on a Mac runner whenever `ios/` changes, starts
it, and saves screenshots. It signs nothing and uploads nothing to Apple.

## Data on each device

Entries are saved first in the browser's own database for the site
(IndexedDB), so logging is instant and works offline. That copy survives
closing the app, restarting the device and app updates. It is removed by
clearing the site's data or deleting the home-screen app, and Safari can
clear it after about a week without a visit unless the app has been added
to the Home Screen. The app asks the browser for persistent storage to
reduce that risk. The cloud copy is the one that protects the data: a
device that is still joined to its family refills itself on the next sync.

**Backup** (Settings → Backup): **Export** saves everything on the device
to one JSON file and records the date; **Import** adds a backup back in,
replacing an entry only when the backup's copy is newer, and never deletes
anything. A spreadsheet (CSV) export of all entries is also available.

## Sync between caregivers

### Inviting a caregiver, or adding another of your own devices

1. On a device that already has the family: **Settings → Sync → Create a
   sync code** (or **Add a device** if it is already syncing).
2. On the new device: on the first screen ("Who's this?"), tap **Joining a
   family that already uses this app? Enter a sync code** and enter it. The
   family's children and caregivers arrive.
3. Pick your name from the list, or add it.

A code works once and expires after 30 minutes; redemption is rate-limited
(10 attempts per 15 minutes per device). Any number of devices can join a
family. There is no recovery code: if every device loses its link at the
same time, the family can no longer be reached, so keep a backup file.

Caregivers are names, not accounts: each device remembers who is using it,
and each entry records who logged it. Names are unique, ignoring capitals
and stray spaces. If two devices each added the same name before they were
joined, the earliest is kept and the others are folded into it.

### How sync works

Each device marks the rows it has changed. A sync pulls first (only rows
the database has stamped as changed since the last pull, paged), keeps
whichever copy of a row was edited most recently, then pushes this device's
changed rows. A database trigger also refuses any write older than the row
it would replace, so a device holding a stale copy can never overwrite a
newer edit.

Sync runs when the app opens, on reconnect, when the app returns to the
foreground, every 30 seconds, and right after each entry is logged. If no
sync has succeeded for an hour, Today shows a "Not synced since…" banner;
Settings always shows the time of the last successful sync.

Nothing is hard-deleted: removed entries and caregivers are marked removed,
so a deletion syncs like any other edit. When the app opens, and whenever
a sync brings in changes, it also removes exact copies of an entry (same
child, same kind, same times), keeping the one created first.

### Setting up the cloud database

Sync needs a Supabase project with anonymous sign-ins enabled. In the SQL
editor, run:

1. `supabase/schema.sql` — **new, empty projects only**. It drops and
   recreates every table.
2. Every file in `supabase/migrations/`, in order:
   - `002_feeds_diapers_milk.sql` — feeds, diapers, milk bags and family
     settings, plus the database-stamped change time and older-write guard
     that sync relies on.
   - `003_fix_pairing_codes.sql` — lets the sync-code functions find
     pgcrypto, which Supabase keeps in its `extensions` schema. Without it,
     creating or joining with a code fails with `function gen_salt(unknown)
     does not exist`.
   - `004_wake_window.sql` — each child's wake window reminder switch and
     optional hand-set range. Until it is run, those settings stay on the
     device they were changed on.

Migrations only add things, never drop anything, and are safe to run more
than once. Until a new one is run the app keeps working: entries the cloud
cannot store yet wait on the device, and Settings → Sync says the database
needs an update.

The project URL and anon key are checked into `src/lib/supabaseClient.ts`
as defaults. That is safe because the anon key is designed to be public;
Row Level Security is what restricts each family's rows to the devices that
joined it. To point the app at a different project, copy `.env.example` to
`.env.local` and set `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`.

Supabase pauses a free project after about a week without activity. A
paused project can be restored from the dashboard; devices then send up
everything they logged in the meantime.

## Importing from Huckleberry

Settings → Backup → **Import from Huckleberry** reads a Huckleberry CSV
export for one child:

- **Sleeps**, **nursing sessions** (with the time on each side) and
  **bottles** (pumped milk or formula; millilitres are converted to ounces).
- **Diapers**: wet or dirty. A diaper logged as both counts as dirty; dry
  ones are skipped.
- **Pumps** (optional, on by default): each becomes a numbered bag in the
  freezer, dated from when it was pumped.

Huckleberry always writes the right side in one column and the left in the
other, so the starting side is only known for single-side feeds. Other
kinds of row (growth, medicine and so on) are not imported.

Each imported entry gets an id worked out from what it is (child, kind,
times), so the same file can be imported again, or on another device,
without creating duplicates, and an entry deleted after import is not
brought back.

## Data model

- **Child**: name, date of birth, typical bedtime / wake time / nap count,
  hidden flag (children are hidden, never deleted), and per-child switches
  for sleep predictions, the wake window reminder (with an optional
  hand-set range), the feed card and the diaper card. A new child
  starts with predictions off; a child aged two or older starts with the
  feed and diaper cards hidden.
- **Caregiver**: a unique first name — identity by convention (which device
  is acting as whom), not authentication
- **SleepSession**: start, end (null while running), excluded-from-
  predictions flag
- **Feed**: nursing (start, end, seconds on each side, which side is
  running, which side it started on) or bottle (time, ounces, pumped or
  formula, and the bag it came from)
- **Diaper**: time, wet or dirty, optional note
- **MilkContainer**: one numbered bag — ounces pumped and left, when it was
  pumped, frozen and last fed from. What is left, where it is and whether
  it is "opened" are worked out from the bottles fed from it, so deleting
  or editing a bottle on any device leaves the bag correct. Numbers are
  never reused.
- **FamilySettings**: how long milk keeps in the fridge, in the freezer and
  once opened (defaults: 4 days, 4 months, 2 hours). Milk can only be
  frozen while unopened and inside its fridge time; leftover from a frozen
  bag goes to the fridge.
- **DayNote**: a free-text note per child per day

All timestamps are stored in UTC and shown in the device's timezone.
