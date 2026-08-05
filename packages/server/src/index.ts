import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { serve } from "bun";
import { db, schema, checkHealth, closePool } from "@draftgg/db";
import { registry } from "@draftgg/core";
import { lolPlugin } from "@draftgg/game-lol";
import { authRoutes } from "./routes/auth";
import { adminRoutes } from "./routes/admin";
import { catalogRoutes } from "./routes/catalog";
import { lineupRoutes } from "./routes/lineups";
import { leaderboardRoutes } from "./routes/leaderboard";
import { meRoutes } from "./routes/me";
import { lookupRoutes } from "./routes/lookup";

// ── Config ───────────────────────────────────────────────
const IS_PROD = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT) || 3001;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-in-production";

if (IS_PROD && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  throw new Error("JWT_SECRET is required in production and must be at least 32 characters");
}
if (!IS_PROD && (JWT_SECRET === "dev-secret-change-in-production" || JWT_SECRET.length < 32)) {
  console.warn("⚠️  Using default JWT_SECRET — change in production!");
}

// ── Register game plugins ────────────────────────────────
registry.register(lolPlugin);

// ── Sync registered plugins → games table ───────────────
async function syncGamePlugins() {
  const plugins = registry.listPlugins();
  for (const plugin of plugins) {
    await db
      .insert(schema.games)
      .values({
        id: plugin.gameId,
        slug: plugin.slug,
        name: plugin.name,
        pluginPackage: `@draftgg/game-${plugin.gameId}`,
      })
      .onConflictDoUpdate({
        target: schema.games.id,
        set: { name: plugin.name, slug: plugin.slug },
      });
  }
  console.log(`✅ Synced ${plugins.length} game plugin(s) to DB`);
}
syncGamePlugins().catch((err) => console.error("Failed to sync game plugins:", err));

// ── Hono app ─────────────────────────────────────────────
const app = new Hono();

app.use("*", logger());
app.use(
  "*",
  cors({
    origin: (origin) => {
      if (!origin) return origin;
      if (origin === FRONTEND_URL) return origin;
      if (!IS_PROD && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
      return null;
    },
    credentials: true,
  }),
);

// Centralized error + 404
app.onError((err, c) => {
  console.error(`✖ ${c.req.method} ${c.req.path} —`, err);
  return c.json({ error: "Internal server error" }, 500);
});
app.notFound((c) => c.json({ error: "Not found" }, 404));

// Health checks
app.get("/health", (c) => c.json({ ok: true }));
app.get("/ready", async (c) => {
  const dbOk = await checkHealth();
  return c.json({ ok: dbOk, db: dbOk });
});

// ── Mount routes ─────────────────────────────────────────
app.route("/", authRoutes);
app.route("/", adminRoutes);
app.route("/", catalogRoutes);
app.route("/", lineupRoutes);
app.route("/", leaderboardRoutes);
app.route("/", meRoutes);
app.route("/", lookupRoutes);

// ── Start ────────────────────────────────────────────────
const server = serve({
  fetch: app.fetch,
  port: PORT,
  hostname: "0.0.0.0",
  // Bun's default is 10s. The live player-lookup route makes several
  // sequential, rate-limited Riot calls (1.5s apart) and can legitimately
  // take ~15-20s to respond — past the default, Bun itself resets the
  // connection before a byte is sent, surfacing upstream as a 502.
  idleTimeout: 30,
});

console.log(`⚔️  DraftGG server running on http://localhost:${PORT}`);

// ── Graceful shutdown ────────────────────────────────────
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down…`);
  setTimeout(() => process.exit(1), 8_000).unref();
  try {
    await server.stop?.(true);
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
