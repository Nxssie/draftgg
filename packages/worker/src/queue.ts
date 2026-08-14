import { Queue, Worker, type Job } from "bullmq";
import type { QueuePort, JobData, JobOptions } from "@draftgg/core";

/**
 * BullMQ adapter implementing QueuePort.
 * Wraps BullMQ queues and provides a unified interface for the worker.
 */
export class BullMQAdapter implements QueuePort {
  private queues = new Map<string, Queue>();
  private connection: { host: string; port: number };

  constructor(redisUrl: string) {
    const url = new URL(redisUrl);
    this.connection = {
      host: url.hostname,
      port: Number(url.port) || 6379,
    };
  }

  private getQueue(name: string): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, {
        connection: this.connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: { age: 86400, count: 1000 },
          removeOnFail: { age: 604800 },
        },
      });
      this.queues.set(name, queue);
    }
    return queue;
  }

  async add(queueName: string, jobData: JobData, opts?: JobOptions): Promise<void> {
    const queue = this.getQueue(queueName);
    // jobData.id doubles as BullMQ jobId AND dedup key — it dedups against *finished*
    // jobs too, including failed ones inside their retention window. opts.deduplicationId
    // is the gentler alternative: it collapses only concurrent enqueues of the same
    // logical job and releases on finish, so the next schedule tick always runs.
    // Deliberately no TTL: with one, BullMQ keeps the key for the whole window even
    // after completion (throttle semantics); without one it also cleans up on manual
    // job removal, so a leaked key is not a practical concern.
    await queue.add(jobData.type, jobData.payload, {
      jobId: opts?.deduplicationId ? undefined : jobData.id,
      priority: opts?.priority,
      deduplication: opts?.deduplicationId
        ? { id: opts.deduplicationId }
        : jobData.id
          ? { id: jobData.id }
          : undefined,
    });
  }

  async addDelayed(
    queueName: string,
    jobData: JobData,
    delayMs: number,
    opts?: { priority?: number },
  ): Promise<void> {
    const queue = this.getQueue(queueName);
    await queue.add(jobData.type, jobData.payload, {
      jobId: jobData.id,
      delay: delayMs,
      priority: opts?.priority,
    });
  }

  async addRepeating(
    queueName: string,
    jobData: JobData,
    everyMs: number,
    opts?: { cron?: string },
  ): Promise<void> {
    const queue = this.getQueue(queueName);
    await queue.add(jobData.type, jobData.payload, {
      jobId: jobData.id,
      repeat: opts?.cron ? { pattern: opts.cron, tz: "UTC" } : { every: everyMs },
    });
  }

  async removeJob(queueName: string, jobId: string): Promise<void> {
    const queue = this.getQueue(queueName);
    const job = await queue.getJob(jobId);
    if (job) await job.remove();
  }

  createWorker(
    queueName: string,
    handler: (jobData: JobData) => Promise<void>,
    opts?: { concurrency?: number },
  ): Worker {
    const worker = new Worker(
      queueName,
      async (job: Job) => {
        await handler({
          id: job.id,
          type: job.name,
          payload: job.data as Record<string, unknown>,
        });
      },
      { connection: this.connection, concurrency: opts?.concurrency ?? 5 },
    );

    worker.on("failed", (job, err) => {
      console.error(`❌ Job ${job?.name} (${job?.id}) failed:`, err.message);
      if (err.cause) console.error("   cause:", err.cause);
    });

    worker.on("completed", (job) => {
      console.log(`✅ Job ${job.name} (${job.id}) completed`);
    });

    return worker;
  }

  /**
   * Expose all BullMQ Queue instances for Bull Board monitoring.
   */
  getAllBullQueues(): Array<{ name: string; queue: Queue }> {
    return [...this.queues.entries()].map(([name, queue]) => ({ name, queue }));
  }

  async close(): Promise<void> {
    for (const queue of this.queues.values()) {
      await queue.close();
    }
  }
}
