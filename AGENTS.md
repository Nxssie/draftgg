# AGENTS.md — DraftGG

Working agreement for anyone (human or AI) changing this repo. Read this before writing code.

**What this is:** DraftGG is a free-to-play fantasy esports platform. Users build a salary-capped
lineup of pro players; each gameweek scores from those players' real performance in official
matches. League of Legends is the only game implemented; the core is game-agnostic by design.

**Stack:** TypeScript (strict) on **Bun**, Bun workspaces monorepo. Hono API, BullMQ + Redis
worker, Postgres via Drizzle, React 19 + Vite + Tailwind v4 frontend. Docker Compose everywhere,
deployed on Coolify.

## Documentation map

| Doc | Read it when |
|---|---|
| `AGENTS.md` (this file) | Always — rules, commands, invariants, known traps |
| `docs/architecture.md` | Changing structure, the data model, scoring or pricing |
| `docs/api.md` | Adding/altering HTTP endpoints or calling them from the frontend |
| `docs/jobs.md` | Touching the worker, queues, ingestion or the gameweek lifecycle |
| `docs/operations.md` | Deploying, debugging production, running manual jobs |
| `draftgg.md` | Original design rationale — **aspirational, not as-built** |

## Commands

```bash
bun install                       # install workspace deps

# Local dev (all three processes, watch mode)
docker compose up -d postgres redis
bun db:migrate                    # apply pending migrations
bun dev                           # server :3001 + worker :3002 + web :5173

bun dev:server                    # or run one at a time
bun dev:worker
bun dev:web

bun test                          # all tests
bun test packages/core            # scoring + pricing units

bun db:generate                   # generate a migration after editing schema.ts
bun db:migrate                    # apply pending migrations
bun db:push                       # dev-only: push schema without a migration

./scripts/compose.sh up           # full stack in Docker
./scripts/compose.sh rebuild worker
./scripts/compose.sh logs worker
./scripts/compose.sh clean        # --no-cache rebuild + force-recreate
```

Web dev talks to the API through Vite's proxy (`/api` and `/auth` → `localhost:3001`); in Docker
nginx proxies the same paths. Frontend code therefore uses root-relative URLs and never a base-URL
env var — keep it that way.

## Repo map and dependency rules

```
packages/
  core/       @draftgg/core     — pure domain: entities, ports, registry, scoring, pricing
  db/         @draftgg/db       — Drizzle schema + migrations (Postgres)
  game-lol/   @draftgg/game-lol — LoL plugin: roster shape, ruleset, stats schema, providers
  server/     @draftgg/server   — Hono API + Discord OAuth (composition root)
  worker/     @draftgg/worker   — BullMQ jobs + schedulers + admin routes (composition root)
  web/        @draftgg/web      — React SPA
```

Allowed import direction, strictly:

```
core  ←  db,  game-lol
core, db, game-lol  ←  server,  worker
web  →  (nothing; talks HTTP only)
```

- `core` imports **nothing** from this repo and performs **no IO** — no Hono, no Drizzle, no
  `fetch`, no `fs`. Its only dependency is `zod`. If you need IO in core, you need a port instead.
- `core` must never import `game-lol` or any game-specific code. Game specifics arrive at runtime
  through `GamePlugin` registration.
- `server` and `worker` are the only composition roots — the only places that wire concrete
  implementations to ports and read most env vars.

## Hard invariants

Break one of these and something silently rots in production. Each has burned us already.

**1. Commit the Drizzle `meta/` directory.**
After editing `packages/db/src/schema.ts`, run `bun db:generate` and commit both the generated
`.sql` file *and* `packages/db/drizzle/meta/` (`_journal.json` + snapshots). The runtime migrator
reads `meta/_journal.json` to know what to apply; without it the server crash-loops with
`Can't find meta/_journal.json`. Never hand-edit generated SQL or snapshots — change the schema
and regenerate. Migrations apply automatically on server container start (see the server
Dockerfile `CMD`); the worker does not run them.

**2. Give one-shot jobs a unique id per invocation.**
`QueuePort.add()` uses `jobData.id` as both the BullMQ `jobId` **and** the deduplication key. A
fixed id gets deduplicated against a stale *failed* job still in Redis, so the job never runs
again — silently. Suffix with something varying (`Date.now()`, a minute bucket, a boot id):

```ts
await queue.add("schedule-sync", { type: "schedule.sync", id: `schedule-sync-boot-${bootId}`, payload: {} });
```

Use a stable id **only** when dedup is the goal (e.g. `stats-final-${matchId}`, so re-running a
backfill doesn't pile up duplicates).

**3. Never trust client-sent prices, budgets or scores.**
`POST /api/lineups` resolves every slot price server-side from `player_prices` for that matchday,
falling back to `defaultPricingPolicy.basePrice`. The client's `priceAtLock` is ignored. Any future
value that gates what a user may do gets the same treatment.

**4. Scoring and pricing are pure, versioned and recompute-from-zero.**
`scorePlayerMatch`, `scoreLineup`, `computePrices` are pure functions in `core` with unit tests
pinning exact numbers. Scoring recomputes a player's whole gameweek from all stored match stats —
it never accumulates onto a previous total, which is what makes re-ingestion idempotent. To change
scoring or pricing rules, **insert a new version**; never mutate the rules of a version that has
already scored real gameweeks. Results carry `ruleSetVersion` and `revision` for exactly this
reason.

**5. Adding a game touches no shared code.**
A new game = a new `packages/game-<id>` exporting a `GamePlugin` (roster shape, ruleset, Zod stats
schema, providers) plus `registry.register(plugin)` in both composition roots. No changes to
`core`, the DB schema, scoring, or the fantasy logic. Per-game stats live in the
`player_match_stats.stats` JSONB column validated by the plugin's schema. If a feature seems to
require a core or schema change to support one game, that's a design smell — reach for a port.

**6. Secrets come from the environment, always.**
No credential ever lands in a tracked file. New env vars go in `.env.example` (documented, with a
safe placeholder) *and* in the relevant `docker-compose.yml` service. Fail fast on missing critical
secrets the way `packages/server/src/index.ts` does for `JWT_SECRET`.

**7. Internal services are never published to the host.**
In `docker-compose.yml`, `server`, `worker`, `postgres` and `redis` use `expose:`, not `ports:`.
Only `web` is reachable, and only through the reverse proxy. Host port publishing for local tooling
belongs in `docker-compose.override.yml`, which is dev-only and not deployed.

**8. Match the file you are editing.**
Naming, formatting, comment density and error-handling style are already consistent per package.
Comments explain *why* (a constraint the code can't express), never *what* the next line does.

## Conventions

- **TypeScript strict.** No `any` in new code (`getUser(c: any)` is legacy, not a pattern).
- **Bun only** — `bun` / `bunx`, never npm/npx. The one exception is `packages/web/Dockerfile`,
  which uses npm; don't "fix" it casually, it's a working build stage.
- **IDs** are strings: `crypto.randomUUID()` or `nanoid()`. **Timestamps** are Unix *seconds*
  (`Math.floor(Date.now() / 1000)`), stored as `integer`. Money/points are `real`.
- **English** for code, identifiers, comments, docs and commit messages.
- **Conventional Commits**, atomic: `type(scope): description` — e.g. `fix(worker): …`,
  `feat(web): …`. One logical change per commit.
- **Never commit or push unless explicitly asked.** Never commit secrets.

## Known warts — do not trust, do not "fix" blindly

These are real inconsistencies in the codebase. They are listed so you neither rely on them nor
waste a change set on them without being asked.

- **`PROVIDER_LOL_STATS` / `PROVIDER_LOL_SCHEDULE` / `PROVIDER_LOL_ROSTERS` are dead config.** No
  code reads them. Provider selection is by *capability lookup order* in
  `packages/game-lol/src/plugin.ts`, influenced only by `FF_LIVE_POLLING` and `FF_GRID_PROVIDER`.
- **`ADMIN_DISCORD_IDS` is unwired** and `users.role` is never checked. The only authorization in
  the API is ownership-based (`fantasyLeagues.createdBy`, `lineup.userId`). There is no admin role.
- **`ADMIN_SECRET` gates the worker's `/admin/*` routes, and it is unset in production.** Those
  routes are safe only because nginx doesn't proxy them (only `/admin/queues` is exposed, behind
  Cloudflare Access). Set `ADMIN_SECRET` before exposing any other admin path.
- **`lineups_user_league_matchday_uq` exists in `schema.ts` and in the Drizzle snapshots but no
  migration ever created it.** The deployed database has a plain index instead. `db:generate` will
  not notice. Fixing it needs a hand-written migration.
- **`GridProvider` is a stub** that declares all five capabilities and throws on every call.
  Enabling `FF_GRID_PROVIDER=true` changes nothing useful because it is registered last and
  capability lookup takes the first match.
- **lolesports live/final stats are gone.** `LolEsportsUnofficialProvider` only declares
  `schedule` + `rosters`; the old feed hosts are decommissioned. Final stats come from Leaguepedia
  (`fetchFinalStatsByTeams`, which is *not* part of the `StatsProvider` interface and needs a cast).
  With default flags **no provider has `liveStats`**, so live polling logs a warning and does
  nothing. This is expected, not a bug to chase.
- **`InMemoryQueue`** in `core/src/ports/queue.ts` runs handlers synchronously, ignores delays, and
  its `pendingJobs` is always 0. It is not a usable test double yet.
- **`plugin.validateStats()` never throws** — invalid stats become all-zeros. A provider mapping
  bug therefore shows up as zero points, not an error.

## Before you claim a change is done

1. `bun test` passes (add cases for new scoring/pricing behaviour — the existing tests pin exact
   numbers on purpose).
2. `cd packages/web && bun run build` succeeds if you touched the frontend. There is no repo-wide
   `tsc --noEmit` that works (the root tsconfig has a broken `rootDir`); the web build is the real
   typecheck gate.
3. Schema change → migration generated, `meta/` committed, and `bun db:migrate` applied cleanly
   against a scratch database.
4. Worker change → exercise the job for real (`docker compose up -d`, then the relevant
   `POST /admin/*` on port 3002) and read the logs. Queue code fails silently by design.
5. Report what you actually verified, and say plainly what you did not.
