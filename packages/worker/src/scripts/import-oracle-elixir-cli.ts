import { importOracleElixirStats } from "../jobs/import-oracle-elixir";
import { BullMQAdapter } from "../queue";

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: bun run packages/worker/src/scripts/import-oracle-elixir-cli.ts <csvPath>");
  process.exit(1);
}

const force = process.argv.includes("--force");
const queue = new BullMQAdapter(process.env.REDIS_URL || "redis://localhost:6379");
const result = await importOracleElixirStats(csvPath, queue, force);
console.log(result);
await queue.close();
process.exit(0);
