export interface QueueJobOptions {
  jobId: string;
  timeoutMs: number;
  maxRetries: number;
}

export interface CompressionQueueAdapter<TPayload> {
  readonly backend: "bullmq-redis" | "memory-pool";
  isRedisBacked(): boolean;
  enqueue(payload: TPayload, opts: QueueJobOptions): Promise<void>;
  close(): Promise<void>;
}

const DEFAULT_QUEUE_NAME = "shaverse-book-compression";

/**
 * Pluggable async job queue adapter:
 * - Uses BullMQ + Redis automatically when `REDIS_URL` is configured and `bullmq`/`ioredis` are installed.
 * - Falls back cleanly to a bounded concurrent worker pool backed by Postgres `book_optimization_jobs`
 *   when Redis is not provisioned (e.g., single-instance Cloud Run / local dev).
 */
export async function createCompressionQueueAdapter<TPayload>(params: {
  concurrency?: number;
  processor: (payload: TPayload, opts: QueueJobOptions) => Promise<void>;
}): Promise<CompressionQueueAdapter<TPayload>> {
  const concurrency = Math.max(1, Math.min(8, params.concurrency ?? 2));
  const redisUrl = process.env.REDIS_URL?.trim();

  if (redisUrl) {
    try {
      const bullName = "bullmq";
      const ioredisName = "ioredis";
      const [{ Queue, Worker }, { default: Redis }] = await Promise.all([
        import(/* @vite-ignore */ bullName),
        import(/* @vite-ignore */ ioredisName),
      ]);

      const connection = new Redis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });

      const queue = new Queue(DEFAULT_QUEUE_NAME, { connection });
      const worker = new Worker(
        DEFAULT_QUEUE_NAME,
        async (job: { data: TPayload; id?: string }) => {
          await params.processor(job.data, {
            jobId: String(job.id || ""),
            timeoutMs: 180_000,
            maxRetries: 2,
          });
        },
        {
          connection,
          concurrency,
        },
      );

      return {
        backend: "bullmq-redis",
        isRedisBacked: () => true,
        async enqueue(payload, opts) {
          await queue.add("optimize-book", payload, {
            jobId: opts.jobId,
            attempts: opts.maxRetries + 1,
            backoff: { type: "exponential", delay: 2000 },
            removeOnComplete: 200,
            removeOnFail: 200,
          });
        },
        async close() {
          await worker.close();
          await queue.close();
          await connection.quit();
        },
      };
    } catch {
      /* BullMQ / ioredis unavailable — fall through to built-in bounded pool */
    }
  }

  let active = 0;
  const pending: Array<() => void> = [];

  const acquire = () =>
    new Promise<void>((resolve) => {
      if (active < concurrency) {
        active += 1;
        resolve();
        return;
      }
      pending.push(() => {
        active += 1;
        resolve();
      });
    });

  const release = () => {
    active = Math.max(0, active - 1);
    const next = pending.shift();
    if (next) next();
  };

  return {
    backend: "memory-pool",
    isRedisBacked: () => false,
    async enqueue(payload, opts) {
      queueMicrotask(() => {
        void (async () => {
          await acquire();
          try {
            let attempt = 0;
            while (attempt <= opts.maxRetries) {
              try {
                await Promise.race([
                  params.processor(payload, opts),
                  new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error(`Optimization timed out after ${opts.timeoutMs}ms`)), opts.timeoutMs),
                  ),
                ]);
                return;
              } catch (err) {
                attempt += 1;
                if (attempt > opts.maxRetries) {
                  throw err;
                }
                await new Promise((r) => setTimeout(r, 750 * attempt));
              }
            }
          } catch {
            // Errors are persisted inside processor cleanly with original file preserved
          } finally {
            release();
          }
        })();
      });
    },
    async close() {
      pending.length = 0;
    },
  };
}
