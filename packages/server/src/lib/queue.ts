import { Queue } from "bullmq";

/**
 * Thin BullMQ producer — the worker owns every consumer; the server only
 * enqueues on-demand jobs (e.g. personal account sync after linking).
 */
const url = new URL(process.env.REDIS_URL || "redis://localhost:6379");
const connection = { host: url.hostname, port: Number(url.port) || 6379 };

const queues = new Map<string, Queue>();

function getQueue(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, { connection });
    queues.set(name, queue);
  }
  return queue;
}

/**
 * Enqueues with a deduplication id: concurrent enqueues collapse into the
 * in-flight job, and the key releases on finish so the next request runs.
 * No TTL on purpose — see the worker's BullMQAdapter for why.
 */
export async function enqueue(
  queueName: string,
  type: string,
  payload: Record<string, unknown>,
  deduplicationId: string,
): Promise<void> {
  await getQueue(queueName).add(type, payload, {
    deduplication: { id: deduplicationId },
  });
}
