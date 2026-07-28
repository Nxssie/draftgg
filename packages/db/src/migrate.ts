import { runMigrations, closePool } from "./index";

try {
  await runMigrations();
  console.log("✅ Migrations complete");
} catch (err) {
  console.error("❌ Migration failed:", err);
  process.exit(1);
} finally {
  await closePool();
}
