import { db, schema } from "@draftgg/db";
import { eq } from "drizzle-orm";
import { registry } from "@draftgg/core";
import { lolPlugin } from "@draftgg/game-lol";
import { scoringComputeJob } from "../jobs/scoring";
import { BullMQAdapter } from "../queue";

registry.register(lolPlugin);
const queue = new BullMQAdapter(process.env.REDIS_URL || "redis://localhost:6379");

const matches = await db
  .selectDistinct({ matchId: schema.playerMatchStats.matchId, matchdayId: schema.matches.matchdayId })
  .from(schema.playerMatchStats)
  .innerJoin(schema.matches, eq(schema.matches.id, schema.playerMatchStats.matchId));

console.log(`Recomputing scores for ${matches.length} matches...`);
for (const m of matches) {
  await scoringComputeJob(m.matchId, m.matchdayId, queue);
}

console.log("Done.");
await queue.close();
process.exit(0);
