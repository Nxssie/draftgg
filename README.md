# DraftGG — Fantasy Esports

Build your dream roster of pro esports players. Free-to-play salary cap / lineup format.
League of Legends at launch; CS2, Valorant, Rocket League on the roadmap.

## Quick Start

```bash
# Install dependencies
bun install

# Start infrastructure (Postgres + Redis)
docker compose up -d postgres redis

# Run database migrations
bun db:migrate

# Start dev servers (server + worker + web)
bun dev
```

- **Server**: http://localhost:3001
- **Web**: http://localhost:5173
- **Worker**: http://localhost:3002

## Architecture

```
packages/
  core/       — Pure domain: entities, ports, registry, scoring, pricing (zero IO)
  db/         — Drizzle schema (Postgres), repos, migrate
  game-lol/   — LoL plugin: roster shape, ruleset, stats schema, providers
  server/     — Hono API + Discord OAuth (composition root)
  worker/     — BullMQ jobs + schedulers (composition root)
  web/        — React 19 + Vite + Tailwind v4
```

### Core Principles

- **Game-agnostic core** — the core never imports game-specific code. Games register via `GamePlugin` + `GameRegistry`.
- **Clean Architecture** — domain → application → ports → infrastructure. `core` has zero IO.
- **Pure scoring & pricing** — deterministic, versioned, recompute-from-zero. Testable with `bun test`.
- **Stats live in JSON** — validated by Zod schemas per game plugin.

## Testing

```bash
bun test                    # all tests
bun test packages/core/     # core only (scoring, pricing)
```

## Production

```bash
docker compose up -d        # web + server + worker + postgres + redis
```

## Environment Variables

See `.env.example` for the full list. Key variables:

| Variable | Description |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `REDIS_URL` | Redis connection string |
| `JWT_SECRET` | Strong random string (>= 32 chars) |
| `DISCORD_CLIENT_ID` | Discord OAuth client ID |
| `DISCORD_CLIENT_SECRET` | Discord OAuth client secret |
| `FF_LIVE_POLLING` | Enable unofficial lolesports polling (default: true) |
| `FF_GRID_PROVIDER` | Enable GRID provider (requires key) |

## License

Private — not for distribution.
