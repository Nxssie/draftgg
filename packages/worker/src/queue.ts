import { Queue, Worker, type Job } from "bullmq";
import type { QueuePort, JobData } from "@draftgg/core";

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

  async add(queueName: string, jobData: JobData, opts?: { priority?: number }): Promise<void> {
    const queue = this.getQueue(queueName);
    await queue.add(jobData.type, jobData.payload, {
      jobId: jobData.id,
      priority: opts?.priority,
      deduplication: jobData.id ? { id: jobData.id } : undefined,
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
  ): Promise<void> {
    const queue = this.getQueue(queueName);
    await queue.add(jobData.type, jobData.payload, {
      jobId: jobData.id,
      repeat: { every: everyMs },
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
      { connection: this.connection, concurrency: 5 },
    );

    worker.on("failed", (job, err) => {
      console.error(`❌ Job ${job?.name} (${job?.id}) failed:`, err.message);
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
