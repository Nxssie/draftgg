# Operations runbook

Production deployment, infrastructure and troubleshooting. Identifiers below are not credentials —
every API call needs a token that lives outside the repo.

## Topology

```
Browser
  → Cloudflare (TLS termination, proxied DNS)
    → Cloudflare Tunnel (cloudflared)
      → Traefik on the Coolify host (192.168.1.152:80)
        → web container (nginx, port 80)
            /                → React SPA (static)
            /api/*, /auth/*  → server:3001
            /health          → server:3001
            /admin/queues    → worker:3002   (Bull Board, gated by Cloudflare Access)
```

`server`, `worker`, `postgres` and `redis` are internal to the compose network — they use `expose`,
never `ports`, so nothing but nginx is reachable from outside.

**Production URL:** https://draft.nxssie.dev · **Queue UI:** https://draft.nxssie.dev/admin/queues

## Coolify

The app is a **Docker Compose buildpack** deployment from `Nxssie/draftgg`, branch `main`, using the
repo's `docker-compose.yml` (`docker-compose.override.yml` is dev-only and is not applied).

| | |
|---|---|
| Coolify | https://coolify.nxssie.dev |
| App UUID | `wpx6dhckc2kirsiktfo365lv` |
| App name | `draftgg:main-hxumxg21y7cqfm72ajdgoe8g` |
| Service domain | `web` → `http://draft.nxssie.dev` (plain `http://` — Cloudflare terminates TLS and the tunnel enters on port 80) |

Environment variables are set in Coolify, not in a `.env` file: `JWT_SECRET`, `DISCORD_CLIENT_ID`,
`DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI`, `FRONTEND_URL`, `ADMIN_DISCORD_IDS`,
`LOLESPORTS_API_KEY`, `LEAGUEPEDIA_BOT_USERNAME`, `LEAGUEPEDIA_BOT_PASSWORD`, `FF_*`,
`PROVIDER_LOL_*`. Coolify's API returns each variable twice — the production set and an all-empty
*preview* set for preview deployments; the empty ones are not a misconfiguration.

`ADMIN_SECRET` is **not** set in production. See the security note under "Manual jobs".

### Deploying

Pushing to `main` triggers a deploy if the GitHub webhook is enabled; otherwise trigger it
explicitly. Credentials live in `~/.config/fish/conf.d/secrets.fish` (gitignored) as
`COOLIFY_ROOT_API_KEY`.

```bash
TOKEN=$COOLIFY_ROOT_API_KEY
APP=wpx6dhckc2kirsiktfo365lv

# Trigger a deploy; returns a deployment_uuid
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://coolify.nxssie.dev/api/v1/deploy?uuid=$APP"

# Poll a deployment
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://coolify.nxssie.dev/api/v1/deployments/<deployment_uuid>" | jq -r .status

# Recent deployments (logs are a JSON-encoded string in .logs)
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://coolify.nxssie.dev/api/v1/deployments/applications/$APP?take=3"

# App status, restart, env vars
curl -s -H "Authorization: Bearer $TOKEN" "https://coolify.nxssie.dev/api/v1/applications/$APP"
curl -s -H "Authorization: Bearer $TOKEN" "https://coolify.nxssie.dev/api/v1/applications/$APP/restart"
curl -s -H "Authorization: Bearer $TOKEN" "https://coolify.nxssie.dev/api/v1/applications/$APP/envs"
```

A deploy takes roughly 90 seconds. Builds occasionally fail on a transient `npm error ECONNRESET`
while installing the frontend's dependencies — just re-trigger.

`docker_compose_domains` must be patched as an **array**, not the JSON string the GET returns:

```bash
curl -s -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"docker_compose_domains":[{"name":"web","domain":"http://draft.nxssie.dev"}]}' \
  "https://coolify.nxssie.dev/api/v1/applications/$APP"
```

### Database migrations

The server container runs `bun packages/db/src/migrate.ts` before starting the API, so **pending
migrations apply automatically on every deploy**. The worker does not migrate. This makes migration
files a hard deploy dependency: if `packages/db/drizzle/meta/_journal.json` is missing from the
image, the server crash-loops (see Troubleshooting).

There is no automated rollback. A destructive migration needs a manual plan.

## Adding a public subdomain

Every service follows the same four-step pattern (flat `*.nxssie.dev` subdomains only — the
Cloudflare universal certificate doesn't cover a second label like `foo.draft.nxssie.dev`).
Cloudflare is managed with the [`cf` CLI](https://developers.cloudflare.com/cf/) — no API token in
the secrets file. Sign in once with `cf auth login` (browser approval; check with `cf auth whoami`).
The login sees two accounts, so pin the one that owns `nxssie.dev` ("Nxssie"):

```bash
cf zones list --name nxssie.dev | jq -r '.[0].account.id'       # account id
export CLOUDFLARE_ACCOUNT_ID=<account-id>
cf tunnels list | jq -r '.[] | "\(.id) \(.name)"'               # the tunnel is proxmox-home
TUNNEL=<tunnel-id>
HOST=foo.nxssie.dev
```

1. **Tunnel ingress** — add a hostname rule pointing at the Coolify host (`http://192.168.1.152`),
   inserted *before* the catch-all `http_status:404` entry. Fetch the current config, insert, put
   it back (`update` replaces the whole config):

   ```bash
   cf tunnels config get "$TUNNEL" \
     | jq --arg h "$HOST" '{config: (.config | .ingress |= (.[:-1]
         + [{hostname: $h, service: "http://192.168.1.152"}] + .[-1:]))}' > tunnel.json
   cf tunnels config update "$TUNNEL" --body "$(cat tunnel.json)"
   ```

2. **DNS** — a proxied `CNAME` to `<tunnel-id>.cfargotunnel.com`:

   ```bash
   cf dns records create --zone nxssie.dev --body "{\"type\":\"CNAME\",\"name\":\"${HOST%%.*}\",
     \"content\":\"$TUNNEL.cfargotunnel.com\",\"proxied\":true}"
   ```

3. **Coolify** — set the service's domain (`http://…`) and redeploy.
4. **Verify** — `curl -I https://<host>/`.

To protect a path instead of a whole host, create a Cloudflare Access app scoped to the path — that's
how the queue UI is secured:

```bash
cf zero-trust access applications create --body '{
    "name": "draftgg-queues",
    "type": "self_hosted",
    "domain": "draft.nxssie.dev/admin/queues",
    "session_duration": "24h",
    "policies": [{ "name": "allow-dev", "decision": "allow",
                   "include": [{ "email": { "email": "dev@nxssie.com" } }] }]
  }'
```

Access sends a one-time code by email (no other identity provider is configured). An unauthenticated
request to a protected path returns `302` to the Access login — a useful health check.

## Observability

```bash
# Aggregated container logs (Coolify merges services — the container= param is unreliable)
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://coolify.nxssie.dev/api/v1/applications/$APP/logs?lines=200"
```

Coolify's log API tends to return whichever container it feels like, so for anything per-service use
the **Coolify UI → the app → Logs / Terminal**, picking the container explicitly. Application health:

```bash
curl -s https://draft.nxssie.dev/health          # server liveness
curl -s https://draft.nxssie.dev/api/games       # registry + API working
```

Pipeline health, from inside the worker container (Coolify UI → Terminal → `worker`):

```bash
curl -s localhost:3002/health
curl -s "localhost:3002/admin/overview?gameId=lol"   # matchday tallies, next gameweek, data presence
curl -s "localhost:3002/admin/matchdays?limit=20"
```

Bull Board at `/admin/queues` is the fastest way to see failed jobs and their stack traces, and to
retry them. Remember it lists only the queues the adapter has materialized (typically
`schedule-sync`, `roster-sync`, `leaderboard-refresh`), so a job in another queue won't appear there
even though it ran — check the container logs for those.

Log rotation is configured per service in compose (10 MB × 3 files, `json-file` driver). There is no
metrics stack, no alerting and **no database backup** for the `pg_data` volume — worth adding
(the restic-to-S3 sidecar pattern used elsewhere on this host would drop straight in).

## Manual jobs

The worker's `/admin/*` routes (full reference in `docs/api.md`) are the operator interface:

```bash
# from inside the worker container
curl -X POST localhost:3002/admin/catalog-sync      # resync leagues/splits/gameweeks/matches
curl -X POST localhost:3002/admin/roster-sync       # resync teams/players
curl -X POST localhost:3002/admin/backfill-stats    # fetch stats for finals that have none
curl -X POST localhost:3002/admin/price-recalc \
  -H 'Content-Type: application/json' -d '{"nextMatchdayId":"<id>"}'
```

For bulk repair, the CLI scripts in `docs/jobs.md` bypass the pipeline's gating —
`recompute-prices-cli.ts` in particular is the standard fix when prices are missing because gameweeks
never finalized.

> **Security note.** `ADMIN_SECRET` is unset in production, so these routes accept any request that
> can reach them. They're currently safe only because nginx doesn't proxy `/admin/*` except
> `/admin/queues`. Set `ADMIN_SECRET` in Coolify before exposing any other admin path, and keep
> Cloudflare Access in front of the queue UI — Bull Board can enqueue and retry jobs.

## Troubleshooting

Real incidents, with the diagnosis that actually worked.

**App status is `restarting`, but the logs look healthy.**
Coolify's aggregated log endpoint often returns the nginx container, which is fine while another
service crash-loops. Reproduce locally with production credentials instead — `docker compose up -d
--build` and `docker logs draftgg-server-1` — or read the per-container logs in the UI.

**Server crash-loops with `Can't find meta/_journal.json`.**
`packages/db/drizzle/meta/` wasn't committed (it was `.gitignore`d), so the migrator had no journal
in the image and the container died before the API started. The `meta/` directory is part of the
migrations and must be tracked. Invariant 1 in `AGENTS.md`.

**Jobs fail with `Failed query: select … from "leagues"`.**
The tables don't exist — migrations never applied. Check the server container's startup logs for
`✅ Database migrations applied`. This is almost always a symptom of the previous problem.

**A restart doesn't re-run the boot sync; the database stays empty.**
BullMQ deduplicated the boot job against the failed one still in Redis. Fixed by giving boot jobs a
per-boot id, but the same trap catches any new fixed-id job. Meanwhile, retry the failed jobs from
Bull Board or enqueue fresh ones with `POST /admin/catalog-sync` (its ids are timestamped).

**Jobs sit in `delayed`.**
Usually normal: that's the exponential backoff between the 3 attempts. Wait a cycle before
concluding anything.

**Every player costs 50 credits, or lineups consume no budget.**
Two distinct causes, both fixed: prices were only seeded for gameweek 1 of a split (now every
unpriced `draft`/`open` matchday gets seeded), and the server used to trust the client's
`priceAtLock` (now resolved server-side). If it recurs, check
`GET /api/games/lol/players?matchdayId=<id>` for `price: null` and run `price-recalc`. A *uniform*
50 with no scoring history is correct — prices only differentiate once gameweeks finalize or history
is imported.

**Bull Board loads but its CSS/JS 404.**
nginx `location` precedence: a regex block (the static-asset cache rule) beats a plain prefix, so
`/admin/queues/static/*.js` was served from the SPA. The proxy block uses `^~` to take priority.
Any new proxied path with static assets needs the same treatment.

**Deploy fails at `RUN npm install` with `ECONNRESET`.**
Transient npm registry failure during the web build. Re-trigger the deploy.

**No live stats are ever ingested.**
Expected. No provider currently declares the `liveStats` capability — see the provider matrix in
`docs/jobs.md`.

**Leaguepedia stops returning data for hours.**
Its circuit breaker trips on the first rate-limit response and stays open for 6 hours by design.
Look for `circuit breaker open` in the worker logs. Setting `LEAGUEPEDIA_BOT_USERNAME` /
`LEAGUEPEDIA_BOT_PASSWORD` raises the limit; don't shorten the cooldown, MediaWiki's counter
punishes retries.

## Local production parity

To reproduce production behaviour locally, run the full stack with the real provider credentials but
throwaway secrets:

```bash
export JWT_SECRET=$(openssl rand -hex 32)
export DISCORD_CLIENT_ID=x DISCORD_CLIENT_SECRET=x \
       DISCORD_REDIRECT_URI=http://localhost/cb FRONTEND_URL=http://localhost
export LOLESPORTS_API_KEY=… LEAGUEPEDIA_BOT_USERNAME=… LEAGUEPEDIA_BOT_PASSWORD=…

docker compose up -d --build
docker exec draftgg-worker-1 \
  bun -e 'fetch("http://localhost:3002/admin/catalog-sync",{method:"POST"}).then(r=>r.text()).then(console.log)'
docker compose logs -f worker
```

`docker-compose.override.yml` publishes Postgres (5432), Redis (6379) and the web container (8080) to
the host for local tooling — so the SPA is at http://localhost:8080 with the same nginx routing as
production. Note `JWT_SECRET` must be at least 32 characters or the server refuses to start in
production mode.
