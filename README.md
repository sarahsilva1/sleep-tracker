# SweetSpot

A fast, ad-free PWA for tracking a baby's sleep, feeds, diapers and pumped
milk. Local-first, private, and built for up to four caregivers sharing up
to four children's data — no accounts, no ads, no clutter.

- **Today**: one card each for sleep (with an optional "Sleepy time near…"
  prediction), feeds (a per-side nursing timer, a quick 10-minute log, and
  bottles of pumped milk or formula) and diapers (one-tap Wet / Dirty).
- **History**: a week chart, a day view, and one sheet to add or edit any
  past entry. A day always runs 12 AM to 12 AM.
- **Milk**: every pumped bag gets a number to write on it; the app tracks
  what is left in each and when it expires in the fridge, the freezer, or
  once opened.
- **Trends**: daily sleep, feeds and diapers over a week or a month.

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

## Sync between caregivers

Sync is backed by a Supabase project with `supabase/schema.sql` applied
(new, empty projects only — it drops and recreates every table), followed
by each file in `supabase/migrations/`, and anonymous sign-ins enabled. The project URL and anon key are checked into
`src/lib/supabaseClient.ts` as defaults — this is safe because the anon key
is designed to be public; Row Level Security in `schema.sql` is what
actually restricts access, not secrecy of that key.

In **Settings** in the app, tap **Create sync code** on the first device,
and enter that code on the second device to join the same family. The code
is a one-time secret used only to link a device to a family — it's never
embedded in a shareable link and is never stored in plaintext.

To point the app at a different Supabase project (e.g. for local dev
against your own instance), copy `.env.example` to `.env.local` and set
`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` — these override the
checked-in defaults.

### Updating the cloud database

Schema changes ship as numbered files in `supabase/migrations/`. They only
add tables, columns, triggers and policies, never drop anything, and are
safe to run more than once: paste the file into the Supabase SQL editor
and run it. Until a new migration is run the app keeps working — entries
that the cloud cannot store yet wait on the phone, and Settings → Sync
says the database needs an update.

### How sync works

Each phone keeps everything in its own IndexedDB and marks rows it has
changed. A sync pulls first (only rows the database has stamped as changed
since the last pull, paged), keeps whichever copy of a row was edited most
recently, then pushes this phone's changed rows. A database trigger also
refuses any write older than the row it would replace, so a phone holding
a stale copy can never overwrite a newer edit. Sync runs on open, on
reconnect, when the app returns to the foreground, every 30 seconds, and
right after each entry is logged. Nothing is hard-deleted: removed entries
and caregivers are marked removed.

## Build

```sh
npm run build   # type-checked production build to dist/
npm run check   # svelte-check + tsc only
npm test        # unit tests (sync, local upgrade, milk rules, day maths)
```

## Deployment

Deployed as a Cloudflare Worker with static assets (`wrangler.jsonc` points
it at the `dist/` build output), connected to this repo via Cloudflare's
Git integration — pushes to the tracked branch rebuild and redeploy
automatically.

A GitHub Pages workflow (`.github/workflows/deploy.yml`) is also available
as an alternate/backup deploy target; it needs **Settings → Pages → Source:
GitHub Actions** enabled on the repo, and serves from
`https://<owner>.github.io/sleep-tracker/`.

## Data model

- **Child**: name, date of birth, typical bedtime / wake time / nap count,
  hidden flag (children are hidden, never deleted), and per-child switches
  for sleep predictions, the feed card and the diaper card
- **Caregiver**: first name — identity by convention (which device is
  acting as whom), not authentication
- **SleepSession**: start, end (null while running), excluded flag
- **Feed**: nursing (start, end, seconds on each side, which side is
  running) or bottle (time, ounces, pumped or formula, and the bag it came
  from)
- **Diaper**: time, wet or dirty, optional note
- **MilkContainer**: one numbered bag — ounces pumped and left, when it
  was pumped, frozen and last fed from. What is left, where it is and
  whether it is "opened" are worked out from the bottles fed from it
- **FamilySettings**: how long milk keeps in the fridge, in the freezer and
  once opened (defaults: 4 days, 4 months, 2 hours)
- **DayNote**: a free-text note per child per day

All timestamps are stored in UTC and shown in the phone's timezone.

## Sync pairing hardening

Setup codes expire after 30 minutes and can only be redeemed once; an
already-joined device can mint additional codes (Settings → Sync → "Add a device") to pair a 3rd/4th caregiver without creating a second family.
Redemption is rate-limited server-side (10 attempts / 15 min per device).
If every device ever loses its local session simultaneously, the family
becomes unreachable — there's no recovery code — so treat the Export button
in Settings → Backup as your backup path, not just a nice-to-have.
