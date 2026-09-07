# Data pipeline: jobs, queues and the gameweek lifecycle

The worker is where esports reality gets turned into fantasy points. It runs thirteen BullMQ
queues, a handful of repeating schedules, an admin HTTP surface and Bull Board, all in one process
on port 3002.

## Queue mechanics

`BullMQAdapter` (`packages/worker/src/queue.ts`) implements `QueuePort` over BullMQ. Defaults for
every job:

```
attempts: 3
backoff:  exponential, 5s base
removeOnComplete: 24h or last 1000
removeOnFail:     7 days
concurrency:      5 per worker
```

Two behaviours drive most of the design decisions in the job code:

**Job id doubles as the deduplication key.** `add()` passes `jobData.id` as both BullMQ's `jobId`
and its `deduplication.id`. A job whose id already exists in Redis — *including a failed one still
inside the 7-day retention window* — is silently dropped. This is why one-shot jobs suffix their ids
with `Date.now()`, a boot id, or a minute bucket, while jobs that *want* collapsing (`stats-final-${matchId}`)
use a stable id on purpose. Getting this wrong produces the worst failure mode in the system: a job
that appears to be enqueued and never runs.

**`opts.deduplicationId` is the in-flight-only alternative.** Passing it skips the `jobId` entirely
and dedups only while the job is waiting/active — the key releases when the job finishes (success
or final failure) or is manually removed, so the next schedule tick always runs. Do **not** set a
TTL on the BullMQ `deduplication` option: with one, the key survives completion for the whole
window (throttle semantics) and post-finish enqueues are silently swallowed. Use this path for jobs
where *concurrent duplicates* are the enemy and re-runs must never be suppressed — today only
`personal-account-sync`.

**Workers are never closed on shutdown.** `close()` closes queues only, so in-flight jobs aren't
drained; the 8-second watchdog in `index.ts` force-exits. Jobs must therefore tolerate being killed
mid-run — which they do, because every write is an idempotent upsert.

Redis connection parsing keeps only host and port from `REDIS_URL`; username, password, database
index and TLS are discarded. A password-protected or TLS Redis needs adapter changes.

## Queues

| Queue | Handler | Payload |
|---|---|---|
| `schedule-sync` | `scheduleSyncJob` | — |
| `roster-sync` | `rosterSyncJob` | — |
| `stats-fetch` | `statsFetchJob` | `{ matchId, matchdayId, isFinal }` |
| `stats-live-poll` | `statsLivePollJob` | `{ matchId, matchdayId }` |
| `lineup-lock` | `lineupLockJob` | `{ matchdayId }` |
| `scoring-compute` | `scoringComputeJob` | `{ matchId, matchdayId }` |
| `score-lineups` | `scoreLineupsJob` | `{ matchdayId }` |
| `scoring-finalize` | `scoringFinalizeJob` | `{ matchdayId }` |
| `price-recalc` | `priceRecalcJob` | `{ nextMatchdayId, fromMatchdayId }` |
| `leaderboard-refresh` | `refreshLeaderboardJob` / `refreshAllLeaderboardsJob` | `{ leagueId, matchdayId }` — `leagueId: "*"` means all |
| `oracle-elixir-sync` | `oracleElixirSyncJob` | — |
| `personal-sync` | `personalSyncDispatchJob` | — |
| `personal-account-sync` | `personalAccountSyncJob` | `{ userId, gameId, platform }` |
| `personal-elo-recompute` | `recomputeAllPersonalElo` | — (triggered by account syncs, deduped per minute) |

### Schedules

| Job | Cadence |
|---|---|
| `schedule.sync` | every **6 h**, plus once at boot |
| `roster.sync` | every **12 h**, plus once at boot, plus 1 h before each gameweek lock |
| `leaderboard.refresh` (all leagues) | every **15 min** |
| `oracle-elixir.sync` | daily 07:15 UTC (cron), only when `FF_ORACLE_ELIXIR_SYNC=true` |
| `personal.sync` | every **15 min** |

Boot jobs use a per-boot id (`schedule-sync-boot-${Date.now()}`) precisely so a stale failed job
can't suppress them — a trap that once left production with an empty database despite repeated
restarts.

## The jobs

### `catalog-sync` — build the esports world

Not a queue of its own; it runs at the start of every `schedule.sync`. Pulls tournaments and
schedules from the unofficial lolesports API for six hardcoded league ids (LEC, LCS, LCK, LPL, MSI,
Worlds; override with `LOL_LEAGUE_IDS`), keeps tournaments in the current and next year, and upserts
`leagues` → `splits` → `matchdays` → `matches` plus `teams` and the `external_ids` rows that let
later jobs find a match at its provider.

Gameweeks come from the provider's `blockName` ("Week 3"): blocks are sorted by earliest start,
numbered from 1, and given `lockAt` = the earliest match start, `endsAt` = the latest start + 3 h.
Matchday ids are deterministic (`${splitId}-gw${n}`), so re-syncing updates rather than duplicates.
On conflict it refreshes timings but **never overwrites `status`** — that belongs to the lifecycle.

When a match is seen as already `final` and has no stats yet, it enqueues a final `stats-fetch`.
Per-league and per-tournament failures are caught and logged so one bad league can't fail the sync.

### `schedule-sync` — the heartbeat

Runs `catalog-sync`, then:

1. Advances `draft` → `open` (`lockAt` in the future) and `draft` → `locked` (`lockAt` already
   passed — recovery for when the worker was down).
2. **Seeds prices** for every `draft`/`open` matchday that has no `player_prices` rows, by enqueuing
   `price-recalc` with `fromMatchdayId: null`. Without this, only gameweeks chained off a previous
   *finalized* gameweek would ever be priced — the reason every player once showed as unpriced.
3. Schedules `lineup-lock` for each open matchday at its `lockAt`, and a `roster-sync` one hour
   before (late substitutions matter).
4. Enqueues a delayed final `stats-fetch` for matches stuck `live` for more than 4 h.
5. Flips `upcoming` matches more than 2 h overdue to `live`.
6. Enqueues `stats-live-poll` for anything currently live, with a minute-bucketed id so concurrent
   syncs collapse into one poll.

### `roster-sync` — teams and players

Finds the first provider with the `rosters` capability and, per competitive league, upserts teams and
players, normalising roles to `top|jungle|mid|adc|support|unknown`. Players are matched by
`(gameId, handle)` and also get an `external_ids` row keyed by handle — the bridge that
`stats-fetch` later uses to attribute stats. Per-league failures are isolated: partial success beats
aborting.

### `lineup-lock` — freeze entries

At `lockAt`: every `draft` lineup for the matchday becomes `locked` with a `lockedAt` stamp, and the
matchday goes `open` → `locked` (guarded on `status = 'open'` so it can't clobber a later state).
Prices were already frozen into `lineup_slots.priceAtLock` at save time.

### `stats-fetch` — ingest match stats

Needs `finalStats` or `liveStats` depending on `isFinal`. Resolves the provider's match id from
`external_ids`, fetches, hashes the raw payload, and skips entirely when the hash matches
`matches.payloadHash` — cheap protection against reprocessing unchanged data.

For a best-of series it fetches each game and merges them through `aggregateSeriesStats` before
scoring. Leaguepedia takes a special path: its final stats are queried by *team names plus date*
(`fetchFinalStatsByTeams`), which isn't part of the `StatsProvider` interface and needs a cast.

Each player's stats go through `plugin.validateStats` and are upserted into `player_match_stats`
with `revision` incremented on conflict. When `isFinal`, the match is marked `final` with its
payload hash. If anything was persisted, it enqueues `scoring-compute`.

Guard clauses cover the common operational realities: unknown match, cancelled/postponed, missing
`external_ids` ("run schedule-sync first"), no capable provider, unchanged payload, empty stats, and
unmappable player handles ("run roster-sync"). Provider errors are re-thrown so BullMQ retries.

### `stats-live-poll` — follow a live match

Self-rescheduling every 60 s while a match is live; stops when it goes final/cancelled/postponed
(enqueuing a final fetch if the final stats were never captured). Marks the matchday `live`.

**With default flags this job can't do its job**: no registered provider declares `liveStats`, so
each tick logs `No provider with liveStats for game lol` and reschedules. Expected until an official
data provider is wired.

### `scoring-compute` → `score-lineups` — points

`scoring-compute` recomputes a player's whole gameweek: it loads every stored match stat for that
player across **all** matches in the matchday, scores each with the plugin's ruleset, sums points and
merges breakdowns, then upserts `player_gameweek_scores` with `ruleSetVersion`, an incremented
`revision` and a `score_audit_logs` entry explaining the recomputation. Once no match in the
matchday is still pending, it enqueues `score-lineups`.

`score-lineups` scores every `locked` lineup — summing its slots' gameweek points, applying the
captain multiplier once — writes `lineup_gameweek_scores`, marks lineups `scored`, refreshes each
affected league's per-gameweek and overall leaderboards, moves the matchday to `settling`, and
schedules `scoring-finalize` after the settle window (`SETTLE_WINDOW_MS`, default 2 h).

If there are no locked lineups it returns early, and **nothing downstream runs** — no settling, no
finalize, no pricing for the next gameweek. That's the single biggest structural gotcha in the
pipeline: a gameweek nobody entered doesn't advance the price chain on its own.

### `scoring-finalize` — close the gameweek

After the settle window: if any match is still not final it reschedules itself 30 minutes out (with
a minute-bucketed id so the retry isn't deduped). Otherwise it marks the matchday `finalized` and
enqueues `price-recalc` for the next gameweek in the split, passing the current one as
`fromMatchdayId` — this is the normal way prices chain forward.

### `price-recalc` — value players

Resolves the game through `matchday → split → league`, then for every player of that game builds:

- `recentScores` — the last 3 **finalized** matchdays' scores (the form window).
- `currentPrice` — the price from `fromMatchdayId`, or, when there is none,
  `seedPrice(seasonScores)` computed from all finalized gameweeks in the **last 365 days**.

Then it calls the pure `computePrices` and batch-upserts `player_prices`. See
`docs/architecture.md` for the formula. With no scoring history at all, every player seeds at the
base price of 50 — which is correct behaviour, not a bug.

### `leaderboard-refresh` — materialize standings

Seeds every league member at 0 points, adds their lineup gameweek scores, sorts and assigns ranks
positionally, then upserts `leaderboard_entries`. `matchdayId: null` writes the cumulative row using
the empty-string sentinel. The all-leagues variant iterates sequentially **without error isolation**
— one failing league aborts the rest of that run (the next 15-minute tick recovers).

### `import-oracle-elixir` — historical backfill

Parses an Oracle's Elixir season CSV, groups rows by game, and matches games to our `matches` by
normalized team-name pair within a ±24 h window (with a small alias table for renamed orgs). Matched
games are aggregated per player through `aggregateSeriesStats` and written as `player_match_stats`
with `sourceProvider: "oracle_elixir"`, then `scoring-compute` is enqueued per match.

By default it only fills matches that have **no** stats; `force` (CLI only) reprocesses all `final`
matches. Two limitations to know: the CSV parser is a naive comma split (no quoted-field handling),
and unlike `stats-fetch` it does not bump `revision` on conflict.

Licensing: Oracle's Elixir data is non-commercial. Use it for internal pricing/backfill only, never
redistribute the raw data.

### `oracle-elixir-sync` — automated season pull

Wraps `import-oracle-elixir` with hands-free delivery: lists the public Google Drive folder
(via `embeddedfolderview`, no credentials), picks the current-season CSV — plus the previous one
during January, while it may still receive corrections — downloads it, and runs the import.

Freshness and dedup state live in Redis per file id. With `GOOGLE_DRIVE_API_KEY` set the job does a
cheap `modifiedTime` pre-check and skips the ~50 MB download when nothing changed; without a key
it downloads anonymously and dedups on the content hash instead.

The real constraint is Drive's **per-file public download quota**: the OE CSV is popular enough that
the quota is often exhausted within hours of its daily update (~07:00 UTC), and it applies to every
direct download path — anonymous, API key, even range requests — because the quota sits on the
owner's file, not on the consumer. The escape hatch is `files.copy`: the copy is a new file with no
public quota — rclone's workaround for popular shared files. Two credential options, checked in
order:

1. **OAuth refresh token** (`GOOGLE_OAUTH_*`) — the copy lives in the user's own My Drive (15 GB
   free quota). The only option for consumer (free) Google accounts. Requires a one-time consent
   flow via a self-made OAuth client (type "Web application") kept in "Production" status so the
   refresh token doesn't expire after 7 days. No Drive API roles needed on the client — just the
   `https://www.googleapis.com/auth/drive` scope.
2. **Service account** (`GOOGLE_SERVICE_ACCOUNT_JSON`) — SAs own no storage quota, so the copy must
   land in a Google Workspace Shared Drive folder (`GOOGLE_DRIVE_COPY_FOLDER_ID`). Does **not**
   work with consumer accounts or regular folders.

Without either, the job re-enqueues itself with a 2 h delay (up to 6 attempts) instead of burning
the BullMQ retries in minutes, and the cron schedule fires at 07:15 UTC, right after the daily
update. A fully-blocked day is harmless either way: the import is a backfill, not the live path.
Quota errors are classified via Drive's JSON `reason` (`downloadQuotaExceeded`) so logs distinguish
them from auth failures.

This is deliberately a batch job and not a `StatsProvider`: Oracle's Elixir publishes with days of
delay, so there is nothing useful to query per match at fetch time. The import writes straight into
`player_match_stats` and enqueues scoring, which is what covers Leaguepedia gaps and seeds prices
with historical data. Memory: the import holds the whole CSV in RAM — it fits the worker's 512 MB
limit as of the 2026 file, but check the container after the first run of a new season.

Manual trigger (works regardless of the flag): `POST /admin/oracle-elixir-sync`.

### `personal-sync` / `personal-account-sync` — solo queue tracking

Separate domain from everything above: a user's *own* matches, not pro play. The dispatcher
(`personal-sync`, every 15 min) enqueues one `personal-account-sync` per row in
`linked_game_accounts`. Every enqueue path for an account — dispatcher, account linking
(`POST /api/me/game-accounts`) and manual refresh (`POST /api/me/game-accounts/:platform/sync`) —
shares a `deduplicationId` keyed by puuid, so concurrent triggers collapse into one in-flight job
instead of racing each other through the rate limiter.

Each account sync asks the plugin's `personalProvider` (the Riot API for LoL; **absent unless
`RIOT_API_KEY` is set**, in which case the job logs a warning and skips) for match ids newer than
`lastSyncAt` minus a 1 h overlap — or the last 30 days for a never-synced account (the initial
backfill). The ids endpoint paginates 100 per page, so windows with more than 100 games aren't
silently truncated. Matches already stored are skipped; new ones are fetched one by one — the Riot
client self-throttles to ~1 request / 1.5 s process-wide to stay under personal-key limits
(100 req / 2 min) and retries once on 429 honouring `Retry-After` — and are upserted under the
`(puuid, matchId)` PK, which is what makes the overlap and re-runs idempotent. `lastSyncAt` only
advances when the job completes, which is why a freshly linked account shows "first sync pending"
for the whole duration of its backfill.

Each account sync also **backfills missing lobbies** and then **triggers the global personal ELO
recompute** (`personal_elo_history` + `personal_elo_seasons`). Since v3, `personal_matches`
carries the whole lobby (`participants` jsonb: puuid + teamId for all 10 players) — rows synced
before v3 are filled from the cheapest source first: another tracked account that already ingested
the same matchId has the identical lobby (one Riot fetch serves every account). What remains is
refetched (summary only, no timeline) **only when another linked account exists** — with a single
account no lobby can ever matter — and capped at 200 Riot calls per sync (a years-deep account
spreads its backfill over cycles, keeping jobs short and the shared rate-limit budget for fresh
matches). A game without a lobby just scores as blind 0.5.

There are three ladders (`LOL_ELO_LADDERS`, stamped in the `ladder` column and part of both PKs):
`normal` over the stored SR normal games (queueIds 400/430/490), `solo` over ranked Solo/Duo (420)
and `flex` over ranked Flex (440), remakes and sub-5-minute games excluded from all. Each is a pure,
Riot-free fold (`computeEloSeries`, `packages/core/src/elo.ts`) run independently — a solo-queue
lobby only sees solo-queue MMRs — with the same math and version. The lobby backfill covers every
ladder queue. A ranked ladder's **first season is anchored** to the account's real standing in its
`anchorQueue` (`eloRatingForStanding`, earliest `ranked_lp_history` snapshot so the seed never
drifts, else the live `ranked_standings` row, else the default 1000): a flat start would make a
Master player spend hundreds of games climbing to a label they already hold. Standings therefore
sync *before* the fold, and recording an account's first-ever snapshot for an anchoring queue forces
the fold, since the dirty check only watches matches. The
math is two-layer, mirroring real ranked: a hidden **MMR** (slow, symmetric) and a visible
**rating** whose per-game delta is modulated by the MMR↔rating gap — wins amplified and losses
damped while the rating sits below the MMR, the reverse above it — so the rating chases the MMR
and plateaus at it instead of oscillating back down. Expected score is **opponent-aware**: for
each game, tracked players' MMRs feed `E = 1/(1+10^((enemyEst − teamEst)/400))` (team averages;
every untracked seat is substituted with the owner's own rating — the matchmaking prior — so a
lobby with no tracked accounts scores exactly 0.5, and beating a tracked smurf pays more than
deaf ±K).

MMRs are mutually dependent, so the fold is **global**: all linked accounts, fixed puuid order,
iterated to the fixed point (max shift ≤ 0.01, capped at 10 passes). Still deterministic and
self-healing: it runs on every sync trigger, but through a **deduped queue job**
(`personal-elo-recompute`, minute-bucketed id) so a cycle folds once instead of once per account,
and a **dirty check** per ladder (match count + win tally vs the history table at the current
`eloVersion`) skips that ladder's fold when nothing changed — a steady-state cycle does two small
aggregate queries per ladder.
An unlink forces a recompute because surviving lobbies referenced the deleted puuid (its removal
keeps the signature clean). Beware: one account's ladder can move when *another* account's matches
sync — that is correct ELO behaviour. Seasons are separate series (UTC-year keys,
`lolEloSeasonForTimestamp`): each season folds from a soft reset of the previous season's final
MMR (`startRating + (finalMmr − startRating) × 0.5`, Riot-style), so a better last season means a
higher starting base, and every season gets an archive row (start/final/peak/W-L). Rows carry
`eloVersion` (`LOL_ELO_VERSION`, 3 as of the opponent-aware change); bumping it re-ladders every
account from zero and drops superseded rows. The current rating is always the row with the highest
`(season, gamesPlayed)`.

Each account sync also refreshes the account's **ranked standings** (`ranked_standings`): it asks the
provider for the current league entries (league-v4, platform-routed — one extra request per account)
and upserts one row per queue, dropping rows for queues the account no longer has an entry in. A
league-v4 failure is logged and does not block the match sync.

## Status lifecycles

**Matchday:** `draft → open → locked → live → settling → finalized`

| Transition | Job | Guard |
|---|---|---|
| → `draft` | catalog-sync | on creation; conflict-update never touches status |
| `draft` → `open` | schedule-sync | `lockAt` in the future |
| `draft` → `locked` | schedule-sync | `lockAt` already passed (recovery path) |
| `open` → `locked` | lineup-lock | guarded on `status = 'open'` |
| any → `live` | schedule-sync (match >2 h overdue), stats-live-poll (every tick) | **no guard — can overwrite `settling`/`finalized`** |
| → `settling` | score-lineups | not already `settling`/`finalized` |
| → `finalized` | scoring-finalize | early-returns if already finalized and if any match is pending |

The two unguarded `live` writes are a real hazard: a stale live-poll can drag a finalized gameweek
backwards. If you touch this area, add the status predicate.

**Match:** `upcoming → live/in_progress → final`, plus `cancelled` / `postponed`. Set by
catalog-sync (from the provider's state), schedule-sync (overdue → live) and stats-fetch (→ final,
with `payloadHash` and `endedAt`).

**Lineup:** `draft → locked` (lineup-lock) `→ scored` (score-lineups).

## Providers

Selection is by **capability lookup in registration order** — first match wins. Registration happens
in `packages/game-lol/src/plugin.ts`.

| Provider | Order | Capabilities | Enabled by |
|---|---|---|---|
| `LolEsportsUnofficialProvider` | 1st | `schedule`, `rosters` | `FF_LIVE_POLLING !== "false"` (default on) |
| `LeaguepediaProvider` | 2nd | `schedule`, `rosters`, `finalStats` | always |
| `GridProvider` | 3rd | all five (stub — throws) | `FF_GRID_PROVIDER === "true"` |

So in practice: **schedules and rosters come from lolesports, final stats from Leaguepedia, and live
stats from nobody.** `PROVIDER_LOL_*` env vars do not participate — they are dead config.

**lolesports** hits `esports-api.lolesports.com` with an `x-api-key` (`LOLESPORTS_API_KEY`, with a
public fallback key baked in). Two independent circuit breakers — one per host — open after 5
failures and half-open after 5 minutes. Schedule pagination is capped at 10 pages per direction. Its
live/final stats capabilities were removed because the old feed hosts are decommissioned.

**Leaguepedia** queries the Cargo API on `lol.fandom.com`. It is the most operationally delicate
piece:

- A shared rate limiter allows **5 calls per 60 s with 1 s minimum spacing**, matching the anonymous
  limit, and serializes concurrent callers process-wide.
- A circuit breaker trips on the **first** `ratelimited` response and stays open for **6 hours**.
  That's deliberate: MediaWiki's rate-limit counter can be pushed forward by rejected requests
  ([T246991](https://phabricator.wikimedia.org/T246991)), so retrying makes things worse.
- `LEAGUEPEDIA_BOT_USERNAME` / `LEAGUEPEDIA_BOT_PASSWORD` (a Special:BotPasswords credential) raise
  the limit; unset means anonymous. Cargo values are escaped before interpolation.
- Rosters only resolve for leagues in its region map (`lec`, `lcs`, `lck`, `lpl`) — international
  events like MSI and Worlds return nothing.
- Attribution: Leaguepedia is CC-BY-SA. Credit it in the UI footer and don't redistribute raw data.

## CLI scripts

Run from the repo root with `DATABASE_URL` and `REDIS_URL` set (or inside the worker container).
These bypass the normal gating, which is exactly the point when repairing data.

```bash
# Re-score every match that has stats (in-process, sequential)
bun packages/worker/src/scripts/recompute-scores-cli.ts

# Re-price every gameweek by chaining each off the previous one in its split.
# Bypasses the "matchday must finalize" gate — the usual fix for missing prices.
bun packages/worker/src/scripts/recompute-prices-cli.ts

# Import an Oracle's Elixir CSV; --force reprocesses matches that already have stats
bun packages/worker/src/scripts/import-oracle-elixir-cli.ts <csvPath> [--force]
```

## Worker environment

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgresql://draftgg:draftgg@localhost:5432/draftgg` | Postgres |
| `REDIS_URL` | `redis://localhost:6379` | BullMQ |
| `WORKER_PORT` | `3002` | health + admin + Bull Board |
| `ADMIN_SECRET` | *(unset)* | bearer token for `/admin/*`; **unset means open** |
| `SETTLE_WINDOW_MS` | `7200000` (2 h) | delay before `scoring-finalize` |
| `LOL_LEAGUE_IDS` | six built-in ids | comma-separated lolesports league ids to sync |
| `LOLESPORTS_API_KEY` | public fallback | `x-api-key` for the lolesports API |
| `LEAGUEPEDIA_BOT_USERNAME` / `_PASSWORD` | *(unset)* | raises the Cargo rate limit |
| `FF_LIVE_POLLING` | `true` | registers the lolesports provider |
| `FF_GRID_PROVIDER` | `false` | registers the GRID stub |
| `GRID_API_KEY` | *(unset)* | required before the GRID stub will attempt anything |
| `FF_ORACLE_ELIXIR_SYNC` | `false` | schedules the daily Oracle's Elixir sync |
| `GOOGLE_DRIVE_API_KEY` | *(unset)* | Drive API v3 key; without it downloads use the quota-limited anonymous path |
| `GOOGLE_OAUTH_CLIENT_ID` | *(unset)* | OAuth 2.0 client id (web app) for the copy fallback (consumer accounts) |
| `GOOGLE_OAUTH_CLIENT_SECRET` | *(unset)* | OAuth 2.0 client secret |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | *(unset)* | OAuth 2.0 refresh token from a one-time consent flow |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | *(unset)* | service account JSON — Workspace only; does not work for consumer accounts |
| `GOOGLE_DRIVE_COPY_FOLDER_ID` | *(unset)* | Shared Drive folder id where SA copies land (Workspace only) |
| `RIOT_API_KEY` | *(unset)* | Riot API key for solo queue tracking; without it personal sync jobs skip and account linking returns 503 |

The worker performs **no fail-fast validation** — every variable silently falls back, including the
database URL. A misconfigured worker looks healthy while doing nothing useful, so verify against
`GET /admin/overview` after any config change.
