import { Hono } from "hono";
import { serve } from "bun";
import { checkHealth, closePool } from "@draftgg/db";
import Redis from "ioredis";
import { registry } from "@draftgg/core";
import { lolPlugin, setLeaguepediaCircuitBreakerStore } from "@draftgg/game-lol";
import { BullMQAdapter } from "./queue";
import { RedisKvStore } from "./redis-kv-store";
import { scheduleSyncJob } from "./jobs/schedule-sync";
import { rosterSyncJob } from "./jobs/roster-sync";
import { statsFetchJob } from "./jobs/stats-fetch";
import { statsLivePollJob } from "./jobs/stats-live-poll";
import { lineupLockJob } from "./jobs/lineup-lock";
import { scoringComputeJob, scoreLineupsJob } from "./jobs/scoring";
import { scoringFinalizeJob } from "./jobs/scoring-finalize";
import { priceRecalcJob } from "./jobs/price-recalc";
import { oracleElixirSyncJob } from "./jobs/oracle-elixir-sync";
import { refreshLeaderboardJob, refreshAllLeaderboardsJob } from "./jobs/leaderboard";
import { personalSyncDispatchJob, personalAccountSyncJob, recomputeAllPersonalElo } from "./jobs/personal-sync";
import { buildAdminRoutes } from "./admin";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter as BullBoardAdapter } from "@bull-board/api/bullMQAdapter";
import { HonoAdapter } from "@bull-board/hono";
import { serveStatic } from "hono/bun";

// ── Config ───────────────────────────────────────────────
const PORT = Number(process.env.WORKER_PORT) || 3002;
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";

// ── Register game plugins ────────────────────────────────
registry.register(lolPlugin);
setLeaguepediaCircuitBreakerStore(new RedisKvStore(new Redis(REDIS_URL)));

// ── Queue adapter ────────────────────────────────────────
const queue = new BullMQAdapter(REDIS_URL);

// ── Job handlers ─────────────────────────────────────────

queue.createWorker("schedule-sync", async (_job) => {
  await scheduleSyncJob(queue);
});

queue.createWorker("roster-sync", async (_job) => {
  await rosterSyncJob();
});

// concurrency: 1 — the only queue that calls Leaguepedia's cargo-query API.
// Several matches finishing within the same minute would otherwise dispatch
// concurrent requests that, combined, can exceed Leaguepedia's real rate
// limit even though each individual job respects the internal rate limiter's
// spacing (see CargoRateLimiter/RateLimitCircuitBreaker in game-lol).
queue.createWorker(
  "stats-fetch",
  async (job) => {
    const { matchId, matchdayId, isFinal } = job.payload as {
      matchId: string;
      matchdayId: string;
      isFinal: boolean;
    };
    await statsFetchJob(matchId, matchdayId, isFinal ?? true, queue);
  },
  { concurrency: 1 },
);

queue.createWorker("stats-live-poll", async (job) => {
  const { matchId, matchdayId } = job.payload as {
    matchId: string;
    matchdayId: string;
  };
  await statsLivePollJob(matchId, matchdayId, queue);
});

queue.createWorker("lineup-lock", async (job) => {
  const { matchdayId } = job.payload as { matchdayId: string };
  await lineupLockJob(matchdayId);
});

queue.createWorker("scoring-compute", async (job) => {
  const { matchId, matchdayId } = job.payload as {
    matchId: string;
    matchdayId: string;
  };
  await scoringComputeJob(matchId, matchdayId, queue);
});

queue.createWorker("score-lineups", async (job) => {
  const { matchdayId } = job.payload as { matchdayId: string };
  await scoreLineupsJob(matchdayId, queue);
});

queue.createWorker("scoring-finalize", async (job) => {
  const { matchdayId } = job.payload as { matchdayId: string };
  await scoringFinalizeJob(matchdayId, queue);
});

queue.createWorker("price-recalc", async (job) => {
  const { nextMatchdayId, fromMatchdayId } = job.payload as {
    nextMatchdayId: string;
    fromMatchdayId: string | null;
  };
  await priceRecalcJob(nextMatchdayId, fromMatchdayId ?? null);
});

queue.createWorker("oracle-elixir-sync", async (job) => {
  const { attempt } = job.payload as { attempt?: number };
  await oracleElixirSyncJob(queue, attempt ?? 0);
});

queue.createWorker("personal-sync", async () => {
  await personalSyncDispatchJob(queue);
});

queue.createWorker("personal-account-sync", async (job) => {
  const { userId, gameId, platform, force } = job.payload as {
    userId: string;
    gameId: string;
    platform: string;
    force?: boolean;
  };
  await personalAccountSyncJob(userId, gameId, platform, { forceLpSnapshot: force });
  // One fold per cycle, not one per account: the dedup id is minute-bucketed
  // (invariant 2) so same-minute completions collapse, and the dirty check
  // inside the fold makes the redundant runs cheap anyway.
  const minuteBucket = Math.floor(Date.now() / 60_000);
  await queue.add(
    "personal-elo-recompute",
    { type: "personal.elo.recompute", id: `personal-elo-recompute-${minuteBucket}`, payload: {} },
    { deduplicationId: `personal-elo-recompute-${minuteBucket}` },
  );
});

queue.createWorker("personal-elo-recompute", async () => {
  await recomputeAllPersonalElo();
});

queue.createWorker("leaderboard-refresh", async (job) => {
  const { leagueId, matchdayId } = job.payload as {
    leagueId: string;
    matchdayId: string | null;
  };

  if (leagueId === "*") {
    await refreshAllLeaderboardsJob();
  } else {
    await refreshLeaderboardJob(leagueId, matchdayId ?? null);
  }
});

// ── Repeating jobs ───────────────────────────────────────

// schedule.sync every 6h
await queue.addRepeating(
  "schedule-sync",
  { type: "schedule.sync", id: "schedule-sync-repeat", payload: {} },
  6 * 60 * 60 * 1000,
);

// roster.sync every 12h
await queue.addRepeating(
  "roster-sync",
  { type: "roster.sync", id: "roster-sync-repeat", payload: {} },
  12 * 60 * 60 * 1000,
);

// leaderboard.refresh for all leagues every 15 min
await queue.addRepeating(
  "leaderboard-refresh",
  { type: "leaderboard.refresh", id: "lb-refresh-all-repeat", payload: { leagueId: "*", matchdayId: null } },
  15 * 60 * 1000,
);

// personal.sync (solo queue tracking) every 15 min
await queue.addRepeating(
  "personal-sync",
  { type: "personal.sync", id: "personal-sync-repeat", payload: {} },
  15 * 60 * 1000,
);

// oracle-elixir.sync daily — opt-in: each run may download a ~50 MB CSV.
// Timed at 07:15 UTC, right after the source file's daily update (~07:00 UTC):
// its public Drive download quota exhausts within hours, so early runs matter.
if (process.env.FF_ORACLE_ELIXIR_SYNC === "true") {
  await queue.addRepeating(
    "oracle-elixir-sync",
    { type: "oracle-elixir.sync", id: "oracle-elixir-sync-repeat", payload: {} },
    24 * 60 * 60 * 1000,
    { cron: "15 7 * * *" },
  );
}

// Kick off an initial schedule.sync and roster.sync on startup.
// Unique id per boot — a fixed id gets deduplicated against old failed
// jobs lingering in Redis, silently skipping the initial sync.
const bootId = Date.now();
await queue.add("schedule-sync", {
  type: "schedule.sync",
  id: `schedule-sync-boot-${bootId}`,
  payload: {},
});
await queue.add("roster-sync", {
  type: "roster.sync",
  id: `roster-sync-boot-${bootId}`,
  payload: {},
});

// ── Bull Board (job monitoring UI) ───────────────────────
const bullBoardAdapter = new HonoAdapter(serveStatic);
bullBoardAdapter.setBasePath("/admin/queues");
const bullQueues = queue.getAllBullQueues().map(
  ({ queue: q }) => new BullBoardAdapter(q),
);
if (bullQueues.length > 0) {
  createBullBoard({
    queues: bullQueues,
    serverAdapter: bullBoardAdapter,
  });
}

// ── Health + Admin endpoints ──────────────────────────────
const healthApp = new Hono();
healthApp.get("/health", async (c) => {
  const dbOk = await checkHealth();
  return c.json({ ok: dbOk, db: dbOk, redis: true, workers: true });
});
healthApp.route("/", buildAdminRoutes(queue));
healthApp.route("/admin/queues", bullBoardAdapter.registerPlugin());

const healthServer = serve({
  fetch: healthApp.fetch,
  port: PORT,
  hostname: "0.0.0.0",
});

console.log(`⚙️  DraftGG worker running on http://localhost:${PORT}`);

// ── Graceful shutdown ────────────────────────────────────
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down worker…`);
  setTimeout(() => process.exit(1), 8_000).unref();
  try {
    await queue.close();
  } catch {}
  try {
    await healthServer.stop?.(true);
  } catch {}
  try {
    await closePool();
  } catch {}
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => console.error("unhandledRejection:", reason));
process.on("uncaughtException", (err) => {
  if ((err as NodeJS.ErrnoException).code === "EPIPE") return;
  console.error("uncaughtException:", err);
});
