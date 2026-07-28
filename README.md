# DraftGG — Fantasy Esports

Build your dream roster of pro esports players. Free-to-play salary cap / lineup format: pick five
players within a budget, score points from their real performance in official matches.

League of Legends at launch (LEC, LCS, LCK, LPL, MSI, Worlds); CS2, Valorant and Rocket League are on
the roadmap — the core is game-agnostic by design.

Live at **https://draft.nxssie.dev**.

## Quick start

```bash
bun install

docker compose up -d postgres redis     # infrastructure
bun db:migrate                          # apply migrations
bun dev                                 # server + worker + web
```

- **Web** http://localhost:5173 — **Server** http://localhost:3001 — **Worker** http://localhost:3002
- Queue UI (Bull Board): http://localhost:3002/admin/queues

Copy `.env.example` to `.env` first. Discord OAuth needs a real app for login to work; everything
else runs with the defaults.

```bash
bun test                       # scoring + pricing units
bun db:generate                # after editing packages/db/src/schema.ts
./scripts/compose.sh up        # full stack in Docker (see --help for more)
```

## Layout

```
packages/
  core/       Pure domain: entities, ports, registry, scoring, pricing (zero IO)
  db/         Drizzle schema + migrations (Postgres)
  game-lol/   LoL plugin: roster shape, ruleset, stats schema, data providers
  server/     Hono API + Discord OAuth (composition root)
  worker/     BullMQ jobs + schedulers + admin routes (composition root)
  web/        React 19 + Vite + Tailwind v4
```

**Principles.** The core never imports game-specific code — games register as a `GamePlugin` at
startup, and per-game stats live in a JSONB column validated by the plugin's Zod schema. Scoring and
pricing are pure, versioned functions that recompute from zero, so re-ingesting corrected stats is
idempotent. Dependencies point inward: `core ← db, game-lol ← server, worker`.

## Documentation

| Doc | Contents |
|---|---|
| **[AGENTS.md](AGENTS.md)** | **Start here.** Commands, dependency rules, hard invariants, known warts |
| [docs/architecture.md](docs/architecture.md) | As-built structure, data model, plugin system, scoring & pricing math |
| [docs/api.md](docs/api.md) | Full HTTP reference: public API, auth, worker admin routes |
| [docs/jobs.md](docs/jobs.md) | Queues, every job, gameweek lifecycle, data providers, CLI scripts |
| [docs/operations.md](docs/operations.md) | Deploy, infrastructure, manual jobs, troubleshooting |
| [draftgg.md](draftgg.md) | Original design doc — rationale and roadmap, *not* as-built |

## Deployment

Docker Compose (`web` + `server` + `worker` + `postgres` + `redis`) on Coolify, behind a Cloudflare
Tunnel. Only the `web` container is exposed; it proxies `/api` and `/auth` to the server and
`/admin/queues` to the worker. Migrations run automatically when the server container starts.
Details and the operator playbook are in [docs/operations.md](docs/operations.md).

## Data sources & attribution

Schedules and rosters come from the unofficial lolesports API; final match stats from
**Leaguepedia** (CC-BY-SA — attribution required, don't redistribute raw data); historical backfill
from **Oracle's Elixir** (non-commercial licence, internal use only). A GRID provider stub exists for
the eventual migration to official Riot data.

## Licence

Private — not for distribution.
