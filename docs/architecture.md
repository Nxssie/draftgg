# Architecture (as built)

How DraftGG is actually structured today. For the original rationale and the roadmap, see
`draftgg.md`; for rules on changing any of this, see `AGENTS.md`.

## The central idea

The domain is *fantasy esports*, not *fantasy League of Legends*. Everything that differs between
games — which stats exist, what they're worth, how many roster slots there are, where data comes
from — lives behind an interface that a game plugin implements. The core knows only generic
concepts: leagues, splits, gameweeks, players, lineups, scores, prices.

The payoff: adding CS2 or Valorant means writing one new package. The cost: per-game stats are an
untyped JSONB blob at the database boundary, validated by the plugin's Zod schema on the way in.

## Packages and boundaries

| Package | Role | May import |
|---|---|---|
| `@draftgg/core` | Domain types, ports, registry, scoring, pricing. Zero IO. | `zod` only |
| `@draftgg/db` | Drizzle schema, pool, migration runner | `core` |
| `@draftgg/game-lol` | The LoL plugin and its data providers | `core` |
| `@draftgg/server` | Hono HTTP API, Discord OAuth. Composition root. | `core`, `db`, `game-lol` |
| `@draftgg/worker` | BullMQ workers, schedulers, admin routes. Composition root. | `core`, `db`, `game-lol` |
| `@draftgg/web` | React SPA | nothing — HTTP only |

`server` and `worker` are two processes over the same use cases: one driven by HTTP, the other by
schedules and queues. Both register `lolPlugin` into the registry at startup and both hold a
Postgres pool. Only the server runs migrations (in its container `CMD`).

## Domain model

Defined as TypeScript types in `packages/core/src/domain.ts`, persisted in
`packages/db/src/schema.ts`. IDs are strings; timestamps are Unix **seconds** in `integer` columns;
points and prices are `real`.

**Catalog** — the real esports world.
`games` → `leagues` (LEC, LCS, LCK, LPL, MSI, Worlds) → `splits` (a season) → `matchdays` (a
gameweek, with `lockAt` and `status`) → `matches`. Plus `teams` and `players`.

**Stats** — the pivot between ingestion and scoring.
`player_match_stats`, keyed `(matchId, playerId)`, holding the per-game stats JSONB, a `revision`
counter and `sourceProvider`.

**Scoring and valuation.**
`scoring_rule_sets` (versioned rules JSONB + `captainMultiplier`), `player_gameweek_scores` (points
+ per-stat `breakdown`, stamped with `ruleSetVersion` and `revision`), `player_prices` (per player
per matchday, with `previousPrice` for trend display), `score_audit_logs` (why a score changed).

**Identity.** `users` — Discord id as primary key, plus `tokenVersion` for JWT revocation.

**Fantasy.** `fantasy_leagues` (private with a `joinCode`, or global; scoped to one competitive
`leagueId` which determines the draftable player pool and gameweeks) → `league_memberships` →
`lineups` → `lineup_slots` (with `priceAtLock` and `isCaptain`) → `lineup_gameweek_scores` →
`leaderboard_entries` (materialized for fast reads).

**External identity mapping.** `external_ids` maps `(entityType, internalId, source)` to a provider's
own id with a `confidence` of `exact | fuzzy | manual`. This is what allows rosters from one source
and stats from another, and what would make a future migration to an official data provider a data
merge rather than a rewrite.

**Personal play.** `linked_game_accounts` (a user's own Riot account, keyed by puuid) →
`personal_matches` (their matches — including the persisted lobby in `participants`, which lets
tracked accounts' MMRs feed each other's expected scores — and rated with
`computePersonalMatchRating`) → `ranked_standings` (a per-queue ladder snapshot: tier/division/LP,
refreshed on every account sync) — the data behind the public per-queue ranked leaderboard.
Alongside it, `personal_elo_history` + `personal_elo_seasons` hold two-layer personal ELO ladders,
keyed by a `ladder` column (`LOL_ELO_LADDERS`): `normal` over SR normal games (400/430/490), `solo`
over ranked Solo/Duo (420) and `flex` over ranked Flex (440), remakes excluded, each an independent series with the same
math — a hidden MMR and a visible rating that chases it, opponent-aware through the persisted
lobbies, recomputed globally from zero on every account sync by a pure fold (`computeEloSeries` in
core), season-scoped (UTC year) with Riot-style soft resets between seasons and a per-season
archive, displayed with cosmetic Riot tier names (`eloTierForRating`). The normal ladder stands in
for ranked without touching real MMR; the ranked ladders start from the account's real standing in
that queue (`eloRatingForStanding`) and then move on results alone, so they can be held against the
real standing. The profile page shows one card per account with a normals / solo / flex switch.

Two conventions worth internalising:

- `leaderboard_entries.matchdayId = ""` (empty string) means the **cumulative/overall** row; a real
  matchday id means a per-gameweek row. Postgres primary key columns can't be NULL, hence the
  sentinel.
- Composite primary keys are used wherever a natural key exists (`(matchId, playerId)`,
  `(playerId, matchdayId)`, `(lineupId, slotId)`, `(leagueId, userId, matchdayId)`). Upserts rely on
  them, which is what makes ingestion and scoring idempotent.

## Ports

Interfaces the core defines so that infrastructure can be swapped.

**`StatsProvider`** (`domain.ts`) — a data source. Declares `providerId`, a `capabilities` array
(`schedule | rosters | liveStats | finalStats | historical`) and four fetch methods. Capabilities
are *declarative data*, not separate interfaces: every provider has all four methods and throws on
the ones it doesn't support. Consumers pick a provider by scanning for the first one whose
`capabilities` includes what they need — so **registration order is the priority order**.

**`QueuePort`** (`ports/queue.ts`) — `add`, `addDelayed`, `addRepeating`, `removeJob`. Implemented
for real by `BullMQAdapter` in the worker. Jobs are `{ id?, type, payload }`.

**`ExternalIdPort`** (`ports/external-id.ts`) — resolve/upsert/fuzzy-find external id mappings.
Declared but currently unused; the jobs query `external_ids` through Drizzle directly.

`ScoringRuleSet`, `RosterShape` and `PricingPolicy` are the other three seams, but they are plain
data/pure-function contracts rather than IO ports.

## The plugin system

```ts
interface GamePlugin {
  gameId: string;
  slug: string;
  name: string;
  rosterShape: RosterShape;          // slots, budget, captain, max per team
  ruleSet: ScoringRuleSet;           // versioned stat → points rules
  statsSchema: z.ZodType;            // shape of the stats JSONB
  providers: StatsProvider[];        // ordered by priority
  score(stats, ctx?): number;
  validateStats(data): Record<string, unknown>;
}
```

`GameRegistry` (`core/src/registry.ts`) is a module-level singleton keyed by `gameId`. Registration
is explicit at startup — `registry.register(lolPlugin)` in `server/src/index.ts` and
`worker/src/index.ts` — not auto-discovery. Registering the same `gameId` twice throws, and looking
up an unregistered game throws, so a misconfigured process fails loudly at boot.

The server also mirrors registered plugins into the `games` table on startup (`syncGamePlugins`), so
the DB has rows for foreign keys while `GET /api/games` still serves the in-memory registry.

### The LoL plugin

**Roster shape** (`game-lol/src/roster-shape.ts`): 5 slots — `top`, `jungle`, `mid`, `adc`,
`support` — a **budget of 300 credits**, `captainSlotRequired: true`, `maxPlayersPerTeam: 5`.
`maxPlayersPerTeam` equals the slot count on purpose — drafting an entire real team is allowed.

**Ruleset** (`rule-set.ts`, version 1, `captainMultiplier: 1.5`): 18 rules. Kills 2.0, deaths -0.5,
assists 1.0, CS 0.02, gold 0.001, turrets 1.0, dragons 2.0, barons 3.0, vision score 0.1, wards
placed 0.2, wards killed 0.3, champion damage 0.001, and capped bonuses for multikills, first blood
and the win. Caps are sized for five occurrences because these stats are summed across a series
(BO5 maximum).

**Stats schema** (`stats-schema.ts`): 21 numeric fields, all `min(0).default(0)`. Three of them
(`damageSelfMitigated`, `healingDone`, `gameDuration`) are ingested but not scored. Validation is
lenient by design — a failed parse logs and returns all zeros rather than throwing, so one bad field
from a provider degrades to zero points instead of killing the pipeline.

## Scoring

Two pure functions in `core/src/scoring.ts`:

```ts
scorePlayerMatch(stats, rules, captainMultiplier?, isCaptain?) → { points, breakdown }
scoreLineup(slotScores, captainMultiplier) → number
```

`scorePlayerMatch` walks the rules, coerces each stat (missing or non-numeric → 0), multiplies by
`pointsPerUnit`, applies the rule's `cap` as an absolute ceiling on that rule's contribution, and
records the rounded value in `breakdown[stat]`. The captain multiplier applies to the *total*, not
to breakdown entries. Everything rounds to 2 decimals.

Careful: applying the captain multiplier in both `scorePlayerMatch(..., isCaptain=true)` and
`scoreLineup` would double it. In the pipeline, player scores are computed *without* captaincy and
the multiplier is applied once, at lineup level.

**Series aggregation** (`stats-aggregation.ts`) merges the games of a best-of series into one stat
line before scoring: volume stats (kills, CS, gold, damage, vision, …) are **averaged per game**,
while counters (multikills, first bloods) are **summed**, and `win` is clamped to 0/1. Without this,
a BO5 would score five times a BO1.

**Idempotence** comes from recomputation, not accumulation: `scoringComputeJob` reloads *all* stored
match stats for the player in that matchday and rewrites the total. Re-ingesting corrected stats
just produces the correct number again, and bumps `revision`.

## Pricing

`core/src/pricing.ts`. Prices are abstract credits, never money.

All three policies share `basePrice: 50`, `floorPrice: 20`, `ceilingPrice: 100`, `formWindow: 3`.

**`relativePricingPolicy` (version 3, active).** Price is the player's percentile rank within the
game's whole player pool, mapped linearly onto `[floorPrice, ceilingPrice]`, instead of anchored to
an absolute score:

- Blends the season-long average (last 365 days of finalized gameweeks, weight 0.75) with recent
  form (last 3 gameweeks, weight 0.25) — same blend as v2 — then ranks every player's blended score
  against the rest of the pool and maps the rank to a price. Players with no score data at all keep
  `basePrice` and are excluded from the ranking so they don't skew it.
- `computeRelativePrices(players, policy, nextMatchdayId)` prices the whole batch at once (ranking
  requires every player's score), unlike `computePrices`, which prices one player at a time.
- v1 and v2 anchor to a fixed neutral score of **113 points per gameweek** (calibrated against real
  LoL esports data, observed range roughly 25–436). That constant compresses real prices into a
  narrow band, since most players' averages sit close to it — floor and ceiling become practically
  unreachable. Ranking against the pool instead guarantees the worst performers always land near
  the floor and the best always land near the ceiling, so a full lineup always requires trading
  stars for value picks.

**`seasonAnchoredPricingPolicy` (version 2, frozen)** and **`defaultPricingPolicy` (version 1,
frozen)** are kept for reference and pinned by tests; neither is wired into `price-recalc.ts`. v2
anchored the blended score to `basePrice` (fixing v1's random walk over the current price) but was
superseded by v3 before it ever priced a real gameweek — do not use it for new matchdays. v1 applied
the form multiplier to the *current* price and only consulted the season average in `seedPrice`.

`computePrices(players, policy, nextMatchdayId)` (v1/v2) maps a batch and records `previousPrice` so
the UI can show a trend arrow; `computeRelativePrices` does the same for v3. Note `computePrices`'s
awkward signature — `policy` has a default but is followed by a required argument, so all three
must always be passed.

Prices are written per `(playerId, matchdayId)`, so a lineup's cost is fixed by the prices in effect
for that gameweek (`lineup_slots.priceAtLock`) and is never retroactively repriced.

## Frontend

React 19 + Vite 6 + Tailwind v4 (zero-config, wired as a Vite plugin; the single
`@import "tailwindcss"` lives in `src/index.css`). React Router with four routes:

| Route | Page |
|---|---|
| `/` | `HomePage` — static marketing content, no API calls |
| `/leagues` | `LeaguesPage` — list/create/join fantasy leagues |
| `/leagues/:leagueId/lineup/:matchdayId` | `LineupPage` — the lineup builder |
| `/leagues/:leagueId/leaderboard` | `LeaderboardPage` — standings, gameweek picker, owner delete |

There is no data-fetching library, no state manager and no API client layer: pages call `fetch`
directly with root-relative paths and `credentials: "include"`. Auth transitions
(`/auth/discord`, `/auth/logout`) are full-page navigations, not `fetch`.

`LineupPage` is where the domain shows up in the UI: it loads the roster shape from `/api/games`,
the priced player pool from `/api/games/:gameId/players?matchdayId=…&leagueId=…`, and enforces the
same constraints as the server (position, budget remaining, max per team, no duplicates) so the UI
can grey out impossible picks. The server re-validates everything regardless — the client checks are
for feedback, not for safety.

Styling is inline `style={{}}` objects with literal hex/rgba values, repeated per component. The CSS
custom properties defined in `index.css` are, in practice, unused. It's consistent, if verbose;
match it rather than introducing a competing approach.
