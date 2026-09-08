# HTTP API reference

Three surfaces:

| Surface | Port | Exposure |
|---|---|---|
| Public API (`server`) | 3001 | proxied at `/api/*`, `/auth/*`, `/health` |
| Worker admin + Bull Board (`worker`) | 3002 | only `/admin/queues` is proxied, behind Cloudflare Access |
| Health/readiness | both | `/health` on each |

All responses are JSON unless stated. Errors use `{ "error": "<message>" }`. Unmatched routes return
`404 {"error":"Not found"}`; an unhandled throw returns `500 {"error":"Internal server error"}` with
the real cause only in the server logs.

## Authentication

Discord OAuth → an HS256 JWT in an httpOnly cookie named **`draftgg_token`** (`sameSite=Lax`,
`secure` in production, 7-day TTL). Claims: `sub` (Discord id), `username`, `tv` (token version),
`iat`, `exp`.

There is no auth middleware. Protected handlers call `getUser(c)`, which reads the cookie, verifies
the signature and expiry, loads the user row, and rejects if `tv` doesn't match
`users.tokenVersion` — that mismatch is the revocation mechanism, and `GET /auth/logout` increments
the stored version to invalidate every outstanding token for that user.

Authorization is **ownership-based only**: a league can be deleted by its `createdBy`, a lineup
touched by its `userId`. There is no admin role in the API (`users.role` and `ADMIN_DISCORD_IDS`
exist but nothing reads them — see the warts list in `AGENTS.md`).

### Auth endpoints

| Method | Path | Notes |
|---|---|---|
| `GET` | `/auth/discord` | Sets a `draftgg_oauth_state` cookie (10 min) and 302s to Discord's authorize URL with `scope=identify`. |
| `GET` | `/auth/discord/callback` | Validates `state`, exchanges `code` for a token, upserts the user, sets `draftgg_token`, 302s to `FRONTEND_URL`. **Always redirects, never returns JSON** — failures land at `FRONTEND_URL?error=state_mismatch\|no_code\|token_failed\|internal`. |
| `GET` | `/api/auth/me` | `200 {"user": null}` when signed out, `200 {"user": {id, discordId, username, displayName, avatarUrl, role, isAdmin}}` when signed in. `isAdmin` is true when the user's `discordId` is in `ADMIN_DISCORD_IDS`. Never 401 — safe to call unconditionally. |
| `GET` | `/auth/logout` | Bumps `tokenVersion`, clears the cookie, 302s to `FRONTEND_URL`. |

## Health

| Method | Path | Response |
|---|---|---|
| `GET` | `/health` (server) | `{"ok": true}` — liveness only, no DB check |
| `GET` | `/ready` (server) | `{"ok": bool, "db": bool}` — **always HTTP 200**, even when the DB is down; read the body |
| `GET` | `/health` (worker, :3002) | `{"ok": bool, "db": bool, "redis": true, "workers": true}` — `redis` and `workers` are hardcoded, only `db` is real |

## Catalog

Read-only and unauthenticated.

**`GET /api/games`** → `{ games: [{ id, slug, name, rosterShape }] }`
Served from the in-memory registry, not the database. `rosterShape` is what the lineup builder needs
(slots, budget, `maxPlayersPerTeam`, `captainMultiplier`).

**`GET /api/games/:gameId/leagues`** → `{ leagues: [...] }`
Competitive leagues (LEC, LCS, …) ordered by tier then name. Unknown `gameId` yields an empty array,
not a 404.

**`GET /api/games/:gameId/players`** → `{ players: [...] }`
Query: `matchdayId?`, `leagueId?`.
Each player carries identity (`id, handle, firstName, lastName, position, imageUrl`), team
(`currentTeamId, teamName, teamAcronym, teamRegion`) and, **only when `matchdayId` is given**,
valuation: `price` (coalesced to the base price of 50 when no price row exists yet),
`previousPrice`, plus `avgPoints` and `gamesPlayed` aggregated over all finalized gameweeks.
`leagueId` scopes the pool to teams in that competitive league's region; an unknown one returns
`400 {"error":"Unknown league: <id>"}`.

**`GET /api/games/:gameId/matchdays`** → `{ matchdays: [...] }`
Query: `limit?` (default 100, capped at 200), `status?` (comma-separated, e.g. `draft,open,locked`),
`leagueId?`. Ordered by `lockAt`. Each row includes `splitSlug` and `leagueName` so the UI can label
gameweeks that share numbers across splits.

**`GET /api/games/:gameId/matchdays/active`** → `{ matchday: {...} | null }`
The earliest matchday still in `draft` or `open` — i.e. the one a user can build for.

**`GET /api/games/:gameId/teams`** → `{ teams: [...] }`, ordered by name.

**`GET /api/matchdays/:id`** → `{ matchday, matches: [...] }` or `404 Matchday not found`.

## Fantasy leagues

**`GET /api/leagues`** → `{ leagues: [...] }`
Every fantasy league. Unauthenticated and unredacted — **it currently includes `joinCode`**, which
leaks invite codes for private leagues. Treat as a known issue; prefer `/api/leagues/me`.

**`GET /api/leagues/me`** → `{ leagues: [...] }` · **auth required**
The caller's leagues, each with `leagueSlug`, `leagueName`, `memberCount` and the caller's `role`.

**`GET /api/leagues/:id`** → `{ league, members: [{ userId, role, joinedAt, username, displayName, avatarUrl }] }`
`404 League not found`.

**`POST /api/leagues`** → `201 { id, joinCode }` · **auth required**
Body `{ name, gameId, leagueId, type?, joinCode? }`. `type` defaults to `"private"`, which generates
an 8-character `joinCode` when none is supplied (global leagues get `null`). `leagueId` is the
*competitive* league the fantasy league draws from. The creator is inserted as `owner`.
Errors: `400` for missing fields, unknown game (`registry.hasPlugin`) or unknown competitive league.

**`POST /api/leagues/join`** → `{ leagueId, name }` · **auth required**
Body `{ joinCode }`. `400 joinCode required`, `404 Invalid join code`, `409 Already a member`.

**`DELETE /api/leagues/:id`** → `{ ok: true }` · **auth required, owner only**
`403 Only the league owner can delete this league`. Memberships, lineups, lineup slots, lineup
scores and leaderboard entries cascade away via foreign keys.

## Lineups

**`GET /api/lineups`** → `{ lineups: [{ ...lineup, slots: [...] }] }` · **auth required**
Query: `leagueId?`, `matchdayId?`. Always scoped to the caller.

**`POST /api/lineups`** → `{ lineupId, totalSpend }` · **auth required**
Body:

```json
{
  "leagueId": "…",
  "matchdayId": "…",
  "slots": [{ "slotId": "top", "playerId": "…", "isCaptain": false }, … ]
}
```

Creates or updates the caller's `draft` lineup for that `(league, matchday)` — an existing draft has
its slots deleted and re-inserted.

**Prices are resolved server-side** from `player_prices` for that matchday, falling back to the
policy base price; any `priceAtLock` sent by the client is ignored. Validation, in order: matchday
exists → status is `draft`/`open` → `lockAt` is still in the future → league exists → slot count
matches the roster shape → total spend within budget → per-team limit respected. All failures are
`400`/`404` with a descriptive message (`Budget exceeded: 265 / 250`, `Matchday has already
locked`, `Too many players from team <id>`, …).

Not transactional: a failure partway through slot insertion can leave a partially populated lineup.
Re-saving fixes it.

**`POST /api/lineups/:id/lock`** → `{ success: true, lockedAt }` · **auth required, owner only**
Requires a complete roster and a captain. Errors: `403 Not your lineup`, `400 Lineup already
locked`, `400 Lineup is incomplete`, `400 Captain must be selected`, plus the same matchday-timing
checks as above.

## Leaderboard

**`GET /api/leaderboard/:leagueId`** → `{ leagueId, matchdayId, entries: [...] }`
Query `matchdayId?`; omit it for the cumulative board. Entries carry `userId, totalPoints, rank`
and the user's display fields, ordered by rank. Unknown league → `entries: []`, not a 404.
Ranking is positional, so **ties receive distinct ranks**.

## Personal play (solo queue tracking)

Requires `RIOT_API_KEY` on server **and** worker; without it linking returns `503` and the
worker skips personal sync jobs. Matches sync incrementally every 15 min via the
`personal-sync` dispatcher (first sync backfills 30 days); the Riot client self-throttles to
stay under personal-key rate limits.

**`GET /api/me/game-accounts`** → `{ accounts: [...] }` · **auth required**
The caller's linked game accounts (Riot ID, platform, region, `lastSyncAt`).

**`POST /api/me/game-accounts`** → `{ account }` · **auth required**
Body: `{ gameName, tagLine, platform, gameId? }` (`gameId` defaults to `lol`, `platform` is a
Riot platform routing id like `euw1`). Resolves the Riot ID to a puuid via account-v1, upserts
the link (re-linking resets `lastSyncAt`, forcing a fresh backfill), and enqueues the first
sync. Errors: `400` missing fields / unknown platform, `404` Riot account not found, `503`
tracking not configured.

**`POST /api/me/game-accounts/:platform/sync`** → `{ ok: true }` · **auth required**
Enqueues an on-demand sync for that linked account. `404` if not linked. Query: `gameId?`.

**`GET /api/me/matches`** → `{ matches: [...], hasMore }` · **auth required**
Query: `gameId?` (default `lol`), `limit?` (default 20, max 100), `offset?`, `queueId?` (e.g.
`420` = ranked solo/duo, `440` = ranked flex; omitted means every queue, including
normals/ARAM). The caller's personal matches across all their linked accounts for that game,
newest first. Each match carries K/D/A, champion, patch, a `stats` JSONB
(cs/vision/gold/damage/wards/level) and, for `lol`, a heuristic 0-10 `rating`
(`packages/game-lol/src/riot/personal-rating.ts`). Ladder-eligible normal games also carry
`eloAfter`/`eloDelta` (from whichever personal ELO ladder the queue belongs to, below); `null` for
matches outside every ladder. `hasMore`
is whether a further page exists (fetched via `offset += limit`), so the client can show/hide a
"load more" control without a separate count query. Items/runes/purchase timeline are
deliberately excluded here — loaded per match on demand, see below.

**`GET /api/me/elo`** → `{ ladders: [...] }` · **auth required**
Query: `gameId?` (default `lol`), `historyLimit?` (default 200, max 1000). One entry per linked
account **per ladder** (`normal` = SR normals, `solo` = ranked Solo/Duo, `flex` = ranked Flex;
`LOL_ELO_LADDERS`) that has at least one ladder game, in that order. Each ladder is two-layer, like real ranked: a visible
**rating** (LP-like, season-scoped) and a hidden **MMR** it chases. Per entry:
`{ puuid, gameName, tagLine, platform, ladder, ladderLabel, season, rating, mmr, tier, peak,
streak: {type, count}, games, wins, losses, history, seasons }`. `season` is the UTC year of the latest game; `rating`/
`mmr`/`peak` are the latest row and the current-season max; `tier` is the rating's cosmetic
Riot-style tier (`eloTierForRating`); `history` is the capped chronological per-game series
(`matchId, playedAt, season, ratingAfter, delta, mmrAfter, win`); `seasons` is the archive — one
row per past/current season with `startRating` (the soft-reset value it started from),
`finalRating`, `finalMmr`, `peak`, games and W/L. The `normal` ladder covers Summoner's Rift normal
games only (queueIds 400/430/490), `solo` ranked Solo/Duo only (420) and `flex` ranked Flex only
(440); remakes and games under 5 min are excluded from all (`packages/game-lol/src/riot/personal-elo.ts`).
ARAM and other modes move none; ladders never feed each other. A ranked ladder's first season starts
from the account's real standing in its `anchorQueue` mapped onto the rating scale
(`eloRatingForStanding`: earliest LP snapshot, else the live standing, else 1000 when unranked);
later seasons soft-reset from MMR like the normal ladder. The
hidden MMR is opponent-aware: lobbies are persisted on each match and tracked accounts' ratings
shift the expected score (untracked seats shrink to the owner's rating), so beating a tracked
higher-rated player pays more than blind ±K.

**`GET /api/me/matches/:matchId`** → `{ match: { items, perks, itemEvents } }` · **auth required**
Build tab data for one of the caller's matches. Matches synced before item events existed have
an empty `itemEvents` — backfilled live from Riot on first request and persisted, so later
views are a plain DB read (`packages/server/src/lib/match-detail.ts`). `404` if the match isn't
one of the caller's.

**`GET /api/me/matches/:matchId/matchup`** → `{ matchup: { matchId, durationSec, participants } }`
· **auth required** · Matchup tab data: all 10 participants (`gameName`, `tagLine`, `championName`,
`teamId` 100/200, `role`, `win`, K/D/A, `items`), fetched live from Riot — never stored. `404` if
the match isn't one of the caller's, `503` if personal tracking isn't configured.

**`GET /api/leaderboards/ranked`** → `{ gameId, queue, queues, entries: [...] }` · public
The ranked ladder of users who linked a game account. Query: `gameId?` (default `lol`),
`queue?` (default the game's first ranked queue). `queues` lists the game's ladders
(e.g. `RANKED_SOLO_5x5`, `RANKED_FLEX_SR`) for building the filter UI; entries carry the Riot
ID (`account.gameName`/`tagLine`/`platform`/`profileIconId`), `tier`/`division`/`leaguePoints`,
`wins`/`losses` and `updatedAt`, ordered by rank (tier → division → LP, `rank` is positional).
Deliberately **no linked-user fields** (Discord identity) — this endpoint is public, the
summoner icon (`profileIconId`, resolved client-side against ddragon) is the only avatar.
Errors: `400` unknown queue, `404` unknown game or game without a ranked ladder.

**`GET /api/leaderboards/ranked/players/:puuid`** → public
Current standing, `account` (Riot ID + `profileIconId`, no Discord fields), LP history
(`history`, query `days?` — one of `7`/`30`/`60`/`90`, default `30`) and `rankedMatches`
(chronological W/L scoped to `queue?` within the `days` window, for the win-rate chart). `404`
unknown game/player/queue. Match history is **not** bundled here —
the page fetches it independently from the route below so a queue filter change doesn't
reload standing/LP/win-rate too.

**`GET /api/leaderboards/ranked/players/:puuid/matches`** → `{ matches: [...], hasMore }` · public
Match history, paginated. Query: `limit?` (default 20, max 100), `offset?`, `queueId?` — same
semantics as `/api/me/matches`. Same per-match shape too, including `stats`/`rating`.

**`GET /api/leaderboards/ranked/players/:puuid/matches/:matchId`** → `{ match: {...} }` · public
Build tab data for this match — same shape and item-events-backfill behavior as
`GET /api/me/matches/:matchId`, scoped to `:puuid` instead of the caller's session.

**`GET /api/leaderboards/ranked/players/:puuid/matches/:matchId/matchup`** → `{ matchup: {...} }`
· public · Same as `GET /api/me/matches/:matchId/matchup`, scoped to `:puuid`. `503` if the
account's platform can't be resolved or personal tracking isn't configured.

**`GET /api/leaderboards/ranked/players/:puuid/duos`** → `{ duos: [...] }` · public
Winrate with every other ranked-pool player: shared games (same team, any queue,
remakes excluded) aggregated from the player's own synced matches — a game counts
once even if the partner hasn't synced. Each entry: `puuid`, `account`
(`gameName`/`tagLine`/`platform`/`profileIconId`, no Discord fields), `games`,
`wins`, `losses`, `lastPlayedAt`; only duos with ≥ 1 shared game, ordered by
games then winrate. Cached ~5 min per player. `404` unknown game/player.

**`GET /api/leaderboards/ranked/players/:puuid/live-game/result`** → `{ match: matchup | null }`
· public · Real result of the live game the panel just watched end. Query: `spectatorGameId?`
(required — the numeric spectator gameId the client kept from the last live poll), `gameId?`
(default `lol`). Resolves to the match-v5 id (`EUW1_<gameId>`) via the account's platform;
match-v5 publishes a finished game a couple of minutes late, so until then the route answers
`200 {"match": null}` and the client retries — successes are cached 30 min, misses 60s. The
matchup carries all 10 participants (`win`, K/D/A), same shape as the Matchup tab.

## Admin API (server, `/api/admin/*`)

Guarded by the Discord allowlist `ADMIN_DISCORD_IDS` (see `packages/server/src/lib/admin.ts` —
the one sanctioned wiring of that env var; `users.role` is never checked). Every `/api/admin/*`
path proxies to the worker's admin surface over `WORKER_URL` (default `http://localhost:3002`;
in Docker Compose `http://worker:3002`), forwarding method, query and body verbatim, sending
`ADMIN_SECRET` as a Bearer token when set. `401` when signed out, `403` when not an admin,
`502` when the worker is unreachable.

| Method | Path | Body | Effect |
|---|---|---|---|
| `POST` | `/api/admin/import-ranked-player` | `{ riotId: "gameName#tagLine" }` or `{ gameName, tagLine, platform? }` | Same as the worker's `/admin/import-ranked-player` — resolves the Riot ID, creates a placeholder user + linked account when new, snapshots league-v4 standings. `platform` defaults `euw1`. |
| `GET` | `/api/admin/tracked-players` | — | Same as the worker's `/admin/tracked-players` — tracked players (no Discord binding) with standings. |
| `POST` | `/api/admin/delete-ranked-player` | `{ puuid }` or `{ gameName, tagLine, platform }` | Same as the worker's `/admin/delete-ranked-player`. |

## Worker admin API (port 3002)

Guarded by `ADMIN_SECRET`: when set, every `/admin/*` request needs
`Authorization: Bearer $ADMIN_SECRET`; **when unset — as in production today — the routes are
open**, and only unreachable because nginx doesn't proxy them. Set the secret before exposing any
of these publicly.

In production, reach them from inside the worker container (see `docs/operations.md`).

| Method | Path | Body / query | Effect |
|---|---|---|---|
| `POST` | `/admin/catalog-sync` | — | Enqueues `schedule-sync`, which also runs the catalog sync (leagues, splits, matchdays, matches from lolesports). |
| `POST` | `/admin/roster-sync` | — | Enqueues `roster-sync` (teams + players). |
| `POST` | `/admin/price-recalc` | `{ nextMatchdayId, fromMatchdayId? }` | Enqueues pricing for a matchday. `400` if the id is missing, `404` if the matchday doesn't exist. |
| `POST` | `/admin/score-lineups` | `{ matchdayId }` | Enqueues lineup scoring for a gameweek. No existence check. |
| `POST` | `/admin/stats-fetch` | `{ matchId, isFinal? }` | Enqueues a stats fetch for one match (`isFinal` defaults `true`). `404` if the match doesn't exist. |
| `POST` | `/admin/backfill-stats` | — | Enqueues a final stats fetch for **every** `final` match with no stats rows. Uses stable job ids, so it's safe to re-run. Needed for matches imported as already-completed history. |
| `POST` | `/admin/import-oracle-elixir` | `{ csvPath }` | Imports an Oracle's Elixir season CSV **synchronously in the request** — it blocks until done and can take a while. Returns `{ ok, gamesParsed, matchesMatched, playersImported }`. The path must be readable inside the container. `force` is not exposed here; use the CLI for that. |
| `POST` | `/admin/oracle-elixir-sync` | — | Enqueues the full Oracle's Elixir pull (Drive listing → download → import). Works regardless of `FF_ORACLE_ELIXIR_SYNC`, which only controls the daily schedule. |
| `POST` | `/admin/personal-sync` | — | Enqueues the `personal-sync` dispatcher (one `personal-account-sync` job per linked account). |
| `POST` | `/admin/import-ranked-player` | `{ riotId: "gameName#tagLine" }` or `{ gameName, tagLine, platform? }` | Adds a summoner to the ranked leaderboard **synchronously**: resolves the Riot ID, creates a placeholder user + linked account when the puuid is new (reuses the existing account otherwise), and snapshots league-v4 standings. Ghost accounts don't backfill match history (`lastSyncAt` is set). Unbound users get the game's profile icon as `avatarUrl` (fetch on every import while missing). `platform` defaults `euw1`. `404` if the Riot ID doesn't resolve. |
| `GET` | `/admin/tracked-players` | — | Lists tracked players (users with `discord_id IS NULL`) with their linked accounts and current standings. |
| `POST` | `/admin/delete-ranked-player` | `{ puuid }` or `{ gameName, tagLine, platform }` | Removes a tracked player: `personal_matches`, `ranked_standings`, the linked account, and — when the user is a ghost (`discord_id` null) — the `users` row. Bound users keep their profile. `404` if the account doesn't exist. |
| `GET` | `/admin/matchdays` | `gameId?` (default `lol`), `limit?` (default 20, max 100) | Recent matchdays with `status`, `lockAt`, `splitSlug`, `leagueName`. |
| `GET` | `/admin/overview` | `gameId?` | Pipeline snapshot. **Field names are misleading**: `leagues` is a 0/1 existence flag, not a count; `hasMatches` ignores `gameId`. `matchdays` is a real per-status tally, and `nextMatchday` is the next draftable gameweek. |

**Bull Board** — the queue UI — is mounted at `/admin/queues` and is the one worker path exposed
publicly (`https://draft.nxssie.dev/admin/queues`, gated by Cloudflare Access). It shows a queue's
waiting/active/completed/failed/delayed jobs and can retry them. Two caveats: it lists only queues
the adapter has materialized (in practice `schedule-sync`, `roster-sync` and `leaderboard-refresh`,
not all ten), and it is **not** covered by `ADMIN_SECRET` — Cloudflare Access is its only guard.
