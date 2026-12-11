# Remaining work and plan — 2026-12-10

This continuation fixed the concrete bugs, security gaps and refinements from the
2026-12-10 review (see "Fixed in this pass" below). This file plans the larger
net-new features that were deliberately **not** built here, because each needs its
own schema/UI work or an owner decision. Nothing here enables a gated channel.

## Fixed in this pass (code)

- **Host "Dismiss report" regression** — report ids are ~74 chars; the resolve
  action capped ids at 60 and rejected every dismissal. Cap raised to 150 and a
  regression test added (`tests/community.integration.mjs`).
- **One-tap joiners can now be marked attended** — the attendance roster and the
  mark-attended eligibility check were built `FROM profiles`, so a member who
  joined a gang without creating a chat profile never appeared. Both now build the
  roster from the people connected to the plan (gang members, confirmed invitees,
  already-attended) and left-join the profile.
- **Pilot-seat exhaustion** — any POST from a fresh device (even an unknown action)
  claimed an active seat. Unknown and host-only actions from non-hosts are now
  rejected before a seat is claimed.
- **Host-login lockout** was keyed to the caller's own cookie (rotate cookie =
  reset). It is now a single global counter for the one host account.
- **Server failures returned 400** on the community/session/upload POST routes,
  so an outage looked like a user error. Real failures now return 503 and are
  logged; validation errors stay 400.
- **Event capacity is enforced** — added `events.capacity` + `events.end_date`
  (migration `0011`). Guided plans store both; marking attendance past capacity is
  rejected. Legacy free-form plans have no capacity and are unlimited, as before.
- **Calendar end time** — the `.ics` reminder now emits `DTEND` when a plan has a
  published end time.
- **Failed email/WhatsApp sends are retryable** — a delivery row that previously
  **failed** can be resent. WhatsApp "unknown" outcomes still block resends on
  purpose (Meta may have delivered).
- **Upload orphans + rate limit** — caption/category are validated before the R2
  put, the object is cleaned up if the DB write fails, and member profile-photo
  uploads are throttled (once / 10s via `profiles.last_upload`).
- **Silent `/tmp` SQLite fallback** on Vercel now fails loudly unless an ephemeral
  path is explicitly opted into (`MOMO_ALLOW_EPHEMERAL_SQLITE=true`).
- **Email letter cover image** (requirement #2) — invitation letters now include a
  brand cover banner served from the site origin.
- **UI**: gallery photos are shown to members (home "scrapbook"); members can add a
  profile photo; host notes are dismissable; the host page shows an outage card
  (not the login form) when an authenticated host hits a 503; error / not-found /
  global-error pages added; `codex-preview` meta and hardcoded site URL removed
  (now `MOMO_SITE_URL`-overridable); dead `app/letters.tsx` and unused
  `Cast`/`SLOGANS` removed; report-flag control enlarged to a 44px AA-contrast
  target; a Prettier config + `format` script added.

## Still to build (needs schema/UI work)

### 1. Real event lifecycle: RSVP, reminders, no-show, cancellation, feedback
Currently a "plan" is a published event plus a free-text/guided description; there
is no per-member RSVP state. Proposed:
- New table `event_rsvps(event_id, user_id, state, updated)` where `state` ∈
  `going | maybe | declined | waitlist | no_show`.
- Member UI on the plan/join view: RSVP going / can't make it; see current count
  vs `capacity`.
- Host UI: RSVP roster, mark no-show (distinct from attended), cancel a plan
  (sets an event `cancelled` flag; keep the row for history).
- Post-event feedback: `event_feedback(event_id, user_id, rating, note, created)`,
  prompted only to attendees after the end time.
- A "past plans" view: the home query already unions past events; surface them in
  a collapsed "what we've done" section.
Est.: 1 migration + ~3 API actions + 2–3 UI components.

### 2. Per-event waiting list
Depends on #1. When `capacity` is reached, new RSVPs become `waitlist`; a
cancellation promotes the oldest `waitlist` to `going`. Host sees the waitlist and
can promote manually. No external notification until the email gate is open (see
owner decisions).

### 3. Plan-published notification
**Blocked by the email sending gate.** When a host publishes a plan, interested
members (interest-list / gang) should get one letter. The send path exists
(`lib/email.ts`) but `EMAIL_SENDING_ENABLED` is off and Gmail is not connected, so
this cannot send today. When the gate opens: add a host-triggered "notify
interested members" action that reuses the reviewed-send path with a per-member
rate cap. Do **not** auto-send on publish.

### 4. Account recovery on a new device
Seats are a random device cookie with no recovery path — a cleared cookie loses
the account. This is also why suspension can be evaded. Options (owner decision
needed, see below): (a) optional one-time recovery code shown once at profile
creation, hashed server-side, redeemable on a new device; (b) tie recovery to a
**verified** email/phone the member already confirmed. (b) reuses existing
verification and is the safer default, but only helps members who verified a
contact. Needs a short security review before building.

### 5. Structured event fields surfaced in the UI
Guided plans already capture host, meeting point, end time, capacity and contact
(in the description, and now `capacity`/`end_date` as columns). Follow-up: show
these as real labelled fields on the plan card instead of parsing the description
text, now that the columns exist.

## Owner decisions / gates (not code)

- **Turnstile** stays off (owner choice; the replay check failed — fix and retest
  before reconsidering).
- **Email sending** (`EMAIL_SENDING_ENABLED`, Gmail/Resend) is off; notifications
  (#3) and the `all:day` budget tuning depend on it.
- **WhatsApp** sending stays gated until the business sender, approved template,
  public signed callback and phone verification are genuinely ready. The retry fix
  here does not enable sending.
- **Account recovery (#4)** needs the owner to choose the mechanism and a security
  review.
- **Unbounded tables** (chat receipts, email deliveries, login limits, audit log,
  messages) will grow forever at scale. Low urgency at pilot size; plan a periodic
  pruning job before a large launch.
- **Deploy order** remains manual (migrations before code); a prior 503 outage came
  from shipping code ahead of its D1 migrations. Keep applying migrations first.

## Repo hygiene (small, optional)

- `package.json` name is still `site-creator-vinext-starter`.
- Drizzle `meta/` snapshots stop at `0008` while migrations run to `0011`
  (`drizzle-kit generate` is unsafe here per `AGENTS.md`; the runtime uses
  `lib/migrations.generated.ts`, which is current).
- 14 stale local `codex/*` branches and the `F:/dwarkesh/momo-pr9` worktree are
  prunable.
