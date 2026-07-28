import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://draftgg:draftgg@localhost:5432/draftgg";

const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

// Fail fast on connection errors at startup.
pool.on("error", (err) => {
  console.error("❌ Postgres pool error:", err.message);
});

export const db = drizzle(pool, { schema });
export { schema };
export { pool };

/**
 * Run pending migrations via drizzle-kit SQL files.
 * Called once at server/worker startup.
 */
export async function runMigrations(): Promise<void> {
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  await migrate(db, {
    migrationsFolder: new URL("../drizzle", import.meta.url).pathname,
  });
  console.log("✅ Database migrations applied");
}

/**
 * Verify the database connection is alive.
 */
export async function checkHealth(): Promise<boolean> {
  try {
    const client = await pool.connect();
    await client.query("SELECT 1");
    client.release();
    return true;
  } catch {
    return false;
  }
}

/**
 * Graceful shutdown — drain the pool.
 */
export async function closePool(): Promise<void> {
  await pool.end();
}
