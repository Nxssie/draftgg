/**
 * QueuePort — abstracted job queue.
 * In-process implementation for tests; BullMQ+Redis for production.
 */
export interface QueuePort {
  add(queueName: string, jobData: JobData, opts?: JobOptions): Promise<void>;
  addDelayed(queueName: string, jobData: JobData, delayMs: number, opts?: JobOptions): Promise<void>;
  addRepeating(
    queueName: string,
    jobData: JobData,
    everyMs: number,
    opts?: JobOptions & { cron?: string },
  ): Promise<void>;
  removeJob(queueName: string, jobId: string): Promise<void>;
}

export interface JobData {
  id?: string;
  type: string;
  payload: Record<string, unknown>;
}

export interface JobOptions {
  priority?: number;
  attempts?: number;
  backoff?: { type: "fixed" | "exponential"; delay: number };
  deduplicationId?: string;
}

/**
 * In-memory queue for testing. No persistence, no retries.
 */
export class InMemoryQueue implements QueuePort {
  private jobs: Array<{ queueName: string; data: JobData; execute: () => Promise<void> }> = [];
  private handlers = new Map<string, (data: JobData) => Promise<void>>();

  onJob(queueName: string, handler: (data: JobData) => Promise<void>): void {
    this.handlers.set(queueName, handler);
  }

  async add(queueName: string, jobData: JobData, _opts?: JobOptions): Promise<void> {
    const handler = this.handlers.get(queueName);
    if (handler) await handler(jobData);
  }

  async addDelayed(queueName: string, jobData: JobData, _delayMs: number, _opts?: JobOptions): Promise<void> {
    const handler = this.handlers.get(queueName);
    if (handler) await handler(jobData);
  }

  async addRepeating(
    _queueName: string,
    _jobData: JobData,
    _everyMs: number,
    _opts?: JobOptions & { cron?: string },
  ): Promise<void> {}

  async removeJob(_queueName: string, _jobId: string): Promise<void> {}

  get pendingJobs() {
    return this.jobs.length;
  }
}
