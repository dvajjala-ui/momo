# Session handoff — 2026-12-11

Entry point for the next session. Read this first, then `AGENTS.md`,
`CODEX_HANDOFF.md`, `docs/PRODUCTION_REQUIREMENTS.md` and
`docs/REMAINING_WORK_2026-12-10.md` (the forward plan).

## Status

- **All developed code is committed and pushed to `origin/main`.** Nothing of the
  code work is uncommitted or unpushed.
- Commits (newest last):
  - `390a31b` — `style: add Prettier and format the source tree` (tooling +
    formatting pass, no behaviour change).
  - `92fde15` — `fix: resolve review bugs, security gaps and missing UI` (all the
    functional work below + migration `0011` + new pages + the plan doc).
  - `5e5c37f` — `build: sync pnpm-lock.yaml with the added prettier devDependency`.
- A push to `main` triggers GitHub CI (`.github/workflows/ci.yml`): typecheck,
  lint, the Vinext Worker build, the Next build (`MOMO_TARGET=next`) and `pnpm test`
  (includes `next-instances`). Check the Actions tab for the result — this machine
  has no `gh` CLI, so CI status cannot be read from the session.
- **Local verification that passed before the push:** `tsc --noEmit`, `pnpm lint`,
  the Worker build, Prettier `--check`, and all 16 runnable test suites
  (`community` 165 checks, `invitations` 111, + 14 others). Not run locally:
  `next build`, `next-instances`, `vercel-storage`, `hosted-*-probe` (the first two
  are covered by CI; the local Next build has stalled on this machine before).

## ⚠️ Before deploying this code

**Apply migration `0011` to the production D1 first.** It adds `events.capacity`,
`events.end_date` and `profiles.last_upload`. The new event-publish, calendar and
attendance queries reference those columns, so running this code against an
un-migrated database 500s on them — the same code-before-migration ordering that
caused a prior 503. Read-only check: `node scripts/cloudflare-migrate.mjs`. Apply:
the `--apply --database-id=<exact uuid>` form, with the private `CLOUDFLARE_*`
settings. Production D1 does not auto-migrate (the gateway path never calls
`migrate()`); only the local sqlite/libsql path does.

## What this session changed (all shipped)

Bugs: host "Dismiss report" (id cap 60→150, + regression test); one-tap gang
joiners can now be marked attended (roster/eligibility no longer require a chat
profile). Security/robustness: unknown/host actions from a non-host no longer claim
a pilot seat; host-login lockout made global (was per-cookie); community/session/
upload failures are logged and session/upload return 503 on real failures; Vercel
`/tmp` SQLite fallback fails loudly unless `MOMO_ALLOW_EPHEMERAL_SQLITE=true`;
uploads validate before the R2 put, clean up orphans on DB failure, and throttle
profile-photo uploads. Features: event capacity enforced + calendar `DTEND`
(migration `0011`); failed email/WhatsApp sends retryable (`unknown` outcomes still
blocked); invitation-letter cover image; gallery shown to members; member
profile-photo UI; dismissable host notes; host outage card vs login form; error /
not-found / global-error pages; `codex-preview` meta + hardcoded URL removed (now
`MOMO_SITE_URL`); dead `app/letters.tsx` and `Cast`/`SLOGANS` removed; report-flag
enlarged to a 44px AA-contrast target; Prettier added (`pnpm format` /
`format:check`).

## New contracts added this session (for future code)

- **Env:** `MOMO_SITE_URL` (overrides `metadataBase`), `MOMO_ALLOW_EPHEMERAL_SQLITE`
  (opt into ephemeral `/tmp` SQLite on Vercel — do not set in production).
- **Schema (migration `0011`):** `events.capacity` (int, null = unlimited),
  `events.end_date` (text), `profiles.last_upload` (int, upload throttle).
- **API:** `POST /api/community { action: 'markNotice', id }` (or `id: 'all'`)
  marks host notes read; it is a no-seat member action.
- **Calendar:** events can carry `endDate`; `buildPlanCalendar` emits `DTEND` when
  present.

## Original review findings and their disposition

Fixed this session: Dismiss-report regression; one-tap attendance; seat
exhaustion; host-login lockout; 400-vs-503 logging; event capacity; calendar end
time; failed email/WhatsApp retry; upload orphans + rate limit; `/tmp` fallback;
gallery display; member photo UI; dismissable notes; host outage screen; email
cover image; layout leftovers; dead code; report-flag a11y; formatter.

Planned, not built (see `docs/REMAINING_WORK_2026-12-10.md`): RSVP / decline /
reminders / no-show / cancellation / post-event feedback / past-plans view;
per-event waiting list; plan-published notification (blocked by the email gate);
account recovery on a new device (needs an owner decision + security review);
surfacing the structured event fields as real labels.

Still open (not yet addressed, lower urgency):
- **Unbounded tables** (chat receipts, email/whatsapp deliveries, login limits,
  audit log, messages) grow forever; add a periodic pruning job before a large
  launch.
- **ICS Host-header reflection** — `buildPlanCalendar` derives the UID/URL hostname
  from `req.url`; a spoofed Host header would point the reminder link elsewhere.
  Low severity (needs the victim to download an attacker-crafted `.ics`).
- **Finer 400-vs-503 split** — business rejections and infra errors share one throw
  channel in the community route, so the status stays 400 (now logged). Tagging
  errors at their source would let infra failures return 503.
- **Suspension evasion** — clearing the device cookie yields a new identity;
  Turnstile is off by owner choice. Tied to account recovery (#4 in the plan).
- **Repo hygiene** — `package.json` name is still `site-creator-vinext-starter`;
  Drizzle `meta/` snapshots stop at `0008` while migrations run to `0011` (runtime
  uses `lib/migrations.generated.ts`, which is current; `pnpm db:generate` is unsafe
  here per `AGENTS.md`); stale local `codex/*` branches and the `momo-pr9` worktree
  are prunable.

## Owner decisions / gates (not code)

Turnstile stays off (replay check failed — fix + retest first). Email sending
(`EMAIL_SENDING_ENABLED`, Gmail/Resend) is off; notifications depend on it.
WhatsApp sending stays gated until the business sender, approved template, public
signed callback and phone verification are ready (the retry fix does not enable
sending). Account recovery needs a chosen mechanism + security review.

## How to work in this repo

- Node ≥22.13 (local v24). `pnpm` 11.25. `tsc`, `lint` and both builds are slow on
  this checkout (Worker build ~7 min; the Next/Turbopack build has stalled locally).
  Run long commands in the background.
- Checks: `pnpm exec next typegen && pnpm exec tsc --noEmit`, `pnpm lint`,
  `pnpm run build` (Worker → `dist/`), `pnpm test` (needs `dist/` and a Next build).
  Individual suites: `node tests/<name>.integration.mjs`. Disposable local
  Worker/D1 check: `node tests/community.integration.mjs` (must never contact real
  recipients — it uses Miniflare + fake providers).
- Formatting: `pnpm format` / `pnpm format:check` (Prettier config in
  `.prettierrc.json`, scope in `.prettierignore`).
- No `gh` CLI on this machine — plan work without it; use `git` directly and read
  CI from the GitHub Actions UI.
- Keep secrets and production participant data out of Git. `.env.cloudflare.local`
  exists on disk (git-ignored) with live-looking `CLOUDFLARE_*`/`R2_*` names — do
  not read back or commit its values.

## Uncommitted work left in the tree (NOT part of the code work)

Intentionally left uncommitted (the owner's creative work; `AGENTS.md` says keep it
out of continuation commits unless the owner asks): `docs/video-series.md`,
`docs/character-films/shared/03-REFERENCE-REGISTER.md`, a locally-merged
`.gitignore` (adds the `*-web.mp4` allow-rule), and ~547 MB of untracked assets
(`docs/video-assets/*` character sheets + `-web.mp4` films, `docs/video-assets/qa.sh`,
`race-short/`). **If the project folder is deleted, this uncommitted work is lost** —
it is not committed or pushed anywhere. Decide to commit/back it up or let it go
before deleting the folder.

## Key file map

- `app/api/community/route.ts`, `app/api/admin/route.ts` — member and host APIs.
- `app/momo.tsx` — client shell (nav, session, profile, chat, host view).
- `lib/momo-server.ts`, `lib/device-session.ts`, `lib/member-access.ts` — identity,
  seats, access gates. `lib/sqlite-d1.ts`, `lib/d1-http.ts` — the D1 adapter.
- `lib/email*.ts`, `lib/whatsapp.ts`, `lib/phone-verification.ts` — invite channels
  (email/WhatsApp sending gated off).
- `db/schema.ts`, `drizzle/`, `lib/migrations.generated.ts` — schema + migration
  chain (through `0011`). `scripts/cloudflare-migrate.mjs` applies to remote D1.
- `cloudflare/db-gateway/`, `cloudflare/chat/` — production Workers (private creds).
