# DraftGG — Fantasy Esports (Plan de implementación)

> **Documento de diseño original — aspiracional, NO refleja el estado actual del código.**
> Se conserva porque explica el *por qué* de las decisiones (core agnóstico, adaptadores de
> proveedor, scoring puro y versionado, riesgos legales de cada fuente de datos), y eso sigue siendo
> válido. Para lo que hay implementado hoy, usa `docs/` — y ante cualquier discrepancia, **gana
> `docs/`**.
>
> Divergencias conocidas respecto a este plan:
> - **Proxy y deploy**: Traefik (Coolify) + Cloudflare Tunnel, no Caddy. Ver `docs/operations.md`.
> - **Bull Board** está en `/admin/queues` (no `/admin/jobs`), protegido con Cloudflare Access.
> - **CI**: no hay `.github/workflows/ci.yml` — se eliminó al desplegar con Coolify.
> - **Alertas** a webhook de Discord y logs JSON estructurados: no implementados.
> - **Selección de proveedor por config** (`PROVIDER_LOL_*`): no implementada. Se resuelve por orden
>   de registro y capacidad; esas variables son configuración muerta.
> - **`reconcile.audit`** y el shadow mode de GRID: no existen. `GridProvider` es un stub que lanza
>   error en todos sus métodos.
> - **Stats en vivo**: ningún proveedor declara `liveStats` — los hosts del feed de lolesports están
>   desmantelados y los stats finales vienen de Leaguepedia.
> - **Roles de admin** (`ADMIN_DISCORD_IDS`, `users.role`): definidos pero sin cablear; la única
>   autorización de la API es por propiedad del recurso.
> - **Colas**: BullMQ desde el principio; `InMemoryQueue` quedó como esqueleto no usable.
>
> Ubicación del repo: `personal/draftgg`. Paquetes `@draftgg/*`.

## Context

Queremos construir **DraftGG**, una plataforma web de *fantasy esports*. En la **fase 1 solo
League of Legends**, pero el **roadmap** incluye Counter-Strike, Valorant, Rocket League, etc.,
así que el núcleo debe ser **agnóstico al juego** desde el día uno.

Decisiones de producto ya cerradas:
- **Formato**: *salary cap / lineup* — el usuario monta una alineación de jugadores pro dentro
  de un presupuesto; cada jornada (gameweek) puntúa según el rendimiento real de esos pros en
  partidos oficiales (LEC, LCK, LPL, LCS, MSI, Worlds...).
- **Free-to-play** — sin dinero real ni apuestas. Ligas privadas entre amigos + leaderboards
  globales. Esto evita por completo la regulación de juego.
- **Producción desde el día 1** — multi-juego en el core, jobs/colas para ingesta y scoring.
- **Nombre**: DraftGG. **Auth**: Discord OAuth.

El mayor riesgo técnico es la **fuente de datos de pro play** de LoL (no hay API oficial pública
de Riot para esports). La pieza arquitectónica central es por tanto un **adaptador de proveedor
de datos intercambiable**.

Es un proyecto greenfield (no existe nada de fantasy/esports en `~/Projects`). Va en
`personal/draftgg`, con notas en `_notes/personal/draftgg.md` (este archivo). Se reutilizan las
convenciones de `personal/back2back` (Bun workspaces, Hono, Drizzle, JWT+cookie, OAuth Discord,
compose Coolify-friendly).

---

## Arquitectura: core agnóstico + plugins de juego

Principio rector (Clean Architecture, DIP): el **core** conoce conceptos genéricos
(`Game`, `League`, `Match`, `Player`, `Lineup`, `ScoringRuleSet`) y **nunca** importa código
específico de LoL. Lo específico de cada juego vive detrás de interfaces que el core define:

- **`StatsProvider`** — cómo obtener y normalizar datos de un juego/fuente (puerto de ingesta).
- **`ScoringRuleSet`** — qué stats dan cuántos puntos (función pura, versionada).
- **`RosterShape`** — slots/posiciones, presupuesto, capitán, máximo de jugadores por equipo.
- **`statsSchema`** (Zod) — forma del blob de stats por jugador y partido.

Un juego se registra como **`GamePlugin`** en un **`GameRegistry`** al arrancar. Añadir CS2/Valorant
en el futuro = crear `packages/game-cs2` con su provider, roster shape, ruleset y schema, y
`registry.register(...)` — **cero cambios** en core, scoring, fantasy o esquema de BD (las stats
viven en JSON, la validación de lineup lee `RosterShape`, el scoring lee `ScoringRuleSet`).

### Capa de proveedores de datos (lo crítico)
`StatsProvider` se resuelve **por juego, por capacidad y por entorno** vía config, para poder
mezclar fuentes y migrar a GRID una capacidad cada vez. Capacidades: `schedule`, `rosters`,
`liveStats`, `finalStats`, `historical`.

| Adapter | Fuente | Rol en fase 1 | Riesgo |
|---|---|---|---|
| `LeaguepediaProvider` | Cargo API (wrapper `poro`) | **Primario** schedules, splits, rosters (lock de lineups) | Bajo (wiki CC-BY-SA, requiere atribución), sintaxis Cargo compleja |
| `LolEsportsUnofficialProvider` | feed no oficial `window/{gameId}` + `details/{gameId}` | **Primario** stats en vivo y post-partido | Alto (ToS/estabilidad) → aislar tras *circuit breaker* + feature flag |
| `GridProvider` (stub) | GRID Esports (oficial Riot) | Interfaz objetivo de producción; lanza `NotConfigured` hasta tener key/partnership | Ninguno legal; requiere acuerdo |
| `OracleElixirImporter` | CSV de Oracle's Elixir | **Solo backfill** histórico para precios iniciales | Licencia no comercial → uso interno, no redistribuir |

Migración a GRID = cambiar el mapa `PROVIDERS_LOL` por capacidad y redeplegar el worker; el
`reconcile.audit` permite correr GRID en *shadow mode* y comparar antes de cortar.

---

## Layout del monorepo (Bun workspaces)

Extiende el patrón `packages/*` de back2back. Las capas de Clean Architecture se expresan como
límites de paquete (el core no puede importar IO):

```
draftgg/
├─ package.json            # workspaces ["packages/*"]; scripts estilo back2back
├─ docker-compose.yml      # web + server + worker + postgres + redis
├─ .env.example
├─ .github/workflows/ci.yml
├─ packages/
│  ├─ core/                # @draftgg/core — PURO, sin Hono/Drizzle/fetch
│  │  └─ src/{domain, application/usecases, scoring, pricing, ports,
│  │          events, registry}/
│  ├─ db/                  # @draftgg/db — schema Drizzle (Postgres) + repos + migrate()
│  ├─ game-lol/            # @draftgg/game-lol — único plugin de fase 1
│  │  └─ src/{providers/, roster-shape.ts, rule-set.ts, stats-schema.ts, plugin.ts}
│  ├─ server/              # @draftgg/server — Hono API + auth (composition root)
│  ├─ worker/              # @draftgg/worker — BullMQ jobs + schedulers (composition root)
│  └─ web/                 # @draftgg/web — React 19 + Vite + Tailwind v4
```

`server` y `worker` comparten `core`, `db` y los plugins; son dos procesos sobre los mismos casos
de uso (HTTP vs schedule/cola). Las funciones de **scoring y pricing son puras** en `core`
(testables con `bun test`, deterministas para recompute).

---

## Modelo de dominio (entidades clave)

IDs = `nanoid` (string). Timestamps = unix seconds. Stats específicas del juego en columnas JSON.

**Catalog**: `Game` · `League` · `Split`(temporada) · `Matchday`/Gameweek (con `lockAt`, `status`)
· `Team` · `Player`(handle, position, currentTeam) · `Match`(status, payloadHash, bestOf) ·
`PlayerMatchStats`(matchId, playerId, **stats JSON**, revision, sourceProvider) — pivote
ingesta↔scoring.

**Scoring/valuation**: `ScoringRuleSet`(game, scope global|competition, **version**, rules JSON) ·
`PlayerGameweekScore`(points, breakdown JSON, ruleSetVersion, revision) · `PlayerPrice`(por
matchday, historial) · `ScoreAuditLog`(old/new points, reason).

**Identity**: `User`(Discord id, displayName, tokenVersion, role).

**Fantasy/competitions**: `FantasyLeague`(global|private, joinCode, ruleSetId opcional) ·
`LeagueMembership` · `Lineup`(por usuario/liga/gameweek, status, totalSpend, lockedAt) ·
`LineupSlot`(slotId, playerId, **priceAtLock**, isCaptain) · `LineupGameweekScore` ·
`LeaderboardEntry`(materializada para lectura rápida; matchdayId null = acumulada).

**Mapeo de IDs externos** (`external_ids`): `entityType` + `internalId` + `source` + `externalId`
+ `confidence` (exact|fuzzy|manual). Es lo que permite "rosters de Leaguepedia + stats de
lolesports" y convierte la migración a GRID en un merge de datos, no un rewrite. Las coincidencias
*fuzzy* van a una cola de revisión admin, nunca merge silencioso.

---

## Motor de scoring

Pipeline por gameweek, **idempotente y versionado**:

1. Match → FINAL ⇒ upsert `PlayerMatchStats` (clave `(matchId, playerId)`) + evento
   `MatchFinalized` ⇒ encola `scoring.compute`.
2. `scoring.compute` (por jugador/match): carga stats, resuelve `ScoringRuleSet` activo, valida
   con Zod, `points = ruleSet.score(stats, ctx)` (**función pura**), upsert `PlayerGameweekScore`
   con `ruleSetVersion` y breakdown.
3. Cuando todos los matches de la gameweek son FINAL ⇒ `scoreLineups`:
   `Σ slot.score × (capitán ? multiplier : 1)` ⇒ upsert `LineupGameweekScore` ⇒
   `rebuildLeaderboards`.

**Correcciones**: scoring es *recompute desde cero* (nunca acumula); un cambio en stats sube
`revision` y re-dispara el pipeline. Las reglas se **versionan** (cambiar reglas inserta nueva
versión, no muta el histórico). `ScoreAuditLog` registra cambios para explicarlos al usuario.

**Pricing**: precios = créditos abstractos. Fase 1 = seed manual (con histórico de Oracle's
Elixir) + ajuste por *forma* entre jornadas (`PricingPolicy` pura y versionada). El gasto del
lineup se valida contra los **precios vigentes al hacer lock** (`priceAtLock`), no retroactivo.

---

## Ingesta, jobs y ciclo de la jornada

**Cola/scheduler**: **BullMQ + Redis** en un contenedor `worker` dedicado (delayed jobs durables,
retry/backoff, dedup por `jobId`, rate-limit por cola, Bull Board para observabilidad). Detrás de
un puerto `Queue` para poder testear in-process sin Redis.

| Job | Cadencia | Notas |
|---|---|---|
| `schedule.sync` | cada 6h + manual | crea gameweeks y encola jobs *delayed* por match |
| `roster.sync` | cada 12h + 1h antes del lock | subs cerca del lock son críticos |
| `lineup.lock` | delayed en el lock (inicio del 1er match) | congela lineups + snapshot de precios |
| `stats.live.poll` | cada 30–60s mientras hay match `live` | provisional; *circuit breaker* |
| `stats.final.ingest` | +15 min tras fin de cada game, re-check horario | supera al `live` |
| `scoring.compute` | event-driven + barrido cada 10 min en ventanas live | recompute total |
| `scoring.finalize` | +2–6h tras último match (ventana de settle) | absorbe correcciones |
| `price.recalc` | entre jornadas | solo lee stats finalizadas |
| `leaderboard.refresh` | cada 2 min en live / 15 min normal | barata, frecuente |
| `reconcile.audit` | tras cada final + barrido nocturno | solo avisa, no muta |

**Ciclo de gameweek**: `draft → open → locked → live → settling → finalized` (con retorno a
`settling` si hay correcciones post-final). Lock recomendado = inicio del primer match. Postponed/
cancelled se manejan por config del ruleset, sin romper el pipeline. Polls live se autoapagan
cuando no hay matches en vivo (coste cercano a cero en estado estable).

---

## Stack e infraestructura

| Decisión | Elección | Razón |
|---|---|---|
| BD | **PostgreSQL** (Drizzle `pg`) | dos escritores (server+worker), recompute pesado, `jsonb`, window functions; SQLite serializa escrituras |
| Cola | **BullMQ + Redis** (puerto `Queue`) | delayed jobs, retry/backoff, rate-limit, dedup, Bull Board |
| Auth | **Discord OAuth** + JWT/cookie http-only + `tokenVersion` | reutiliza `lib/jwt.ts` de back2back; fricción mínima para gamers |
| API | **REST** (Hono) con tipos/validación **Zod compartidos en `@draftgg/core`** | type-safety extremo a extremo sin acoplar el build web |
| Realtime | Polling fase 1 → SSE fase 1.5 (live ticks) | KISS al lanzar |
| Deploy | docker-compose (web+server+worker+postgres+redis) en Coolify, **Caddy** + Cloudflare | honra el stack self-host; server/worker internos (`expose`, nunca `ports:`) |

Observabilidad: logs JSON estructurados (con rotación como back2back), Bull Board en `/admin/jobs`
(tras auth en Caddy), `/health` en server y worker, y alertas a webhook de Discord cuando un job
crítico agota reintentos, el breaker del proveedor abre o `schedule.sync` lleva N horas sin éxito.

---

## Estrategia de datos y riesgos (honesto)

- El feed **no oficial de lolesports** es un **puente, no destino**: aislado tras feature flag +
  circuit breaker; **no redistribuir** datos crudos, servir solo puntuaciones derivadas. Conseguir
  **GRID Open Access** desde ya (gratis para startups pre-revenue) y migrar antes de cualquier
  monetización.
- **Leaguepedia** es la red de seguridad para `finalStats` básicos (K/D/A) y la fuente de rosters/
  schedules; respetar atribución CC-BY-SA en el footer y cachear (cambian poco).
- **Oracle's Elixir** solo para backfill/pricing interno (licencia no comercial).
- Campos ausentes por fuente ⇒ "categoría no puntuada", nunca 0. Reconciliación con precedencia
  `manual > grid(final) > lolesports(final) > leaguepedia(final) > cualquier live`.

---

## Secuencia de implementación

1. **Scaffold** del workspace + `core` (entidades, ports, registry) + `game-lol` (roster shape 5
   slots top/jungle/mid/adc/support + capitán, ruleset, stats schema) — puro, testeado con `bun test`.
2. **`db`**: schema Drizzle (Postgres) incl. `external_ids`, repos, `migrate()` al arranque.
3. **`server`**: composition root + Discord OAuth (port de back2back) + rutas catalog/lineups/
   leagues/leaderboards/admin.
4. **`worker`**: puerto `Queue` (in-process primero → BullMQ), jobs de ingesta (Leaguepedia +
   lolesports), pipeline de scoring, pricing, rebuild de leaderboards.
5. **`web`**: constructor de lineup (presupuesto + `RosterShape`), leaderboards, ligas privadas.
6. Promover cola a BullMQ+Redis; añadir `GridProvider` cuando llegue el acuerdo; probar el *seam*
   con un segundo juego (CS2/Valorant).

Archivos de referencia (convenciones a reproducir):
`back2back/packages/server/src/db/{schema.ts,index.ts}` (Drizzle + migrate de arranque),
`back2back/packages/server/src/lib/jwt.ts` (JWT HS256 + revocación), `back2back/docker-compose.yml`
(compose Coolify-friendly), `back2back/packages/server/src/index.ts` (validación fail-fast de env,
tareas periódicas, graceful shutdown).

---

## Verificación

- **Unit (core)**: `bun test` sobre `scoring.score()` y `PricingPolicy` con casos LoL conocidos
  (mismas stats + misma versión de ruleset ⇒ mismos puntos; recompute idempotente).
- **Ingesta**: ejecutar `schedule.sync` y `roster.sync` contra Leaguepedia/lolesports en un split
  reciente; verificar upserts y mapeo en `external_ids` (sin duplicados; fuzzy a cola admin).
- **End-to-end de jornada**: crear una `FantasyLeague`, montar un lineup dentro de presupuesto,
  forzar el lock, ingerir stats de una jornada ya jugada, comprobar `PlayerGameweekScore`,
  `LineupGameweekScore` y el leaderboard; simular una corrección de stats y verificar el re-scoring
  + entrada en `ScoreAuditLog`.
- **Infra**: `docker compose up` (web+server+worker+postgres+redis); healthchecks verdes, Bull
  Board accesible, login Discord OK, alerta a webhook al matar un job crítico.

---

## Fuentes (investigación de datos)

- [Unofficial Lolesports API docs](https://vickz84259.github.io/lolesports-api-docs/)
- [Leaguepedia — Module:CargoQuery](https://lol.fandom.com/wiki/Module:CargoQuery) · wrapper JS [`poro`](https://github.com/pacexy/poro)
- [GRID Open Access](https://grid.gg/open-access/) · [The League of Legends Data Portal (GRID)](https://grid.gg/get-league-of-legends/)
- [Official Esports Data — Powered by Riot Games](https://riotesportsdata.com/en-us/)
