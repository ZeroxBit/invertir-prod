import { MarketDataError } from '@invertir/market-data';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { JOB_NAMES } from '../../src/constants';
import { JobRunner } from '../../src/jobs/job-runner';
import { DEFAULT_JOB_OPTIONS } from '../../src/jobs/queue-port';
import type { JobHandler } from '../../src/jobs/types';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { TEST_REDIS_URL } from './constants';
import { createRedis, resetRedis, waitFor } from './helpers';

/**
 * Comprueba con BullMQ de verdad que el mapeo de errores decide los reintentos: un error
 * reintentable deja el job esperando su backoff (30 s) y los demás lo dan por fallado sin más
 * intentos.
 */
const QUEUE = 'market-data-errors-test';
const connection = parseRedisUrl(TEST_REDIS_URL);

let redis: Redis;
let queue: Queue;
let worker: Worker;
let failure: Error | undefined;
let attemptsSeen: number[];

beforeAll(async () => {
  redis = createRedis();
  await resetRedis(redis);
  queue = new Queue(QUEUE, { connection });

  const failing: JobHandler = {
    run: async () => {
      throw failure;
    },
  };
  const noop: JobHandler = { run: async () => ({ symbols: 0, rows: 0, failures: 0 }) };
  const runner = new JobRunner(
    {
      [JOB_NAMES.catalogSync]: noop,
      [JOB_NAMES.backfill]: noop,
      [JOB_NAMES.quotesPoll]: failing,
      [JOB_NAMES.intradaySync]: noop,
      [JOB_NAMES.dailySync]: noop,
    },
    { debug: () => undefined, log: () => undefined, warn: () => undefined, error: () => undefined },
  );
  attemptsSeen = [];
  worker = new Worker(
    QUEUE,
    (job: Job) => {
      attemptsSeen.push(job.attemptsMade + 1);
      return runner.run(job.name, job.data, {
        attempt: job.attemptsMade + 1,
        attempts: job.opts.attempts ?? 1,
      });
    },
    { connection, concurrency: 1 },
  );
});

afterAll(async () => {
  await worker.close();
  await queue.close();
  await resetRedis(redis);
  await redis.quit();
});

beforeEach(async () => {
  await queue.obliterate({ force: true });
  attemptsSeen = [];
});

async function runFailing(error: Error): Promise<Job> {
  failure = error;
  const job = await queue.add(JOB_NAMES.quotesPoll, {}, DEFAULT_JOB_OPTIONS);
  await waitFor('el primer intento', async () => attemptsSeen.length > 0 || undefined);
  // Da tiempo a que BullMQ asiente el estado tras el fallo.
  await waitFor(
    'el job deja de estar activo',
    async () => (await job.getState()) !== 'active' || undefined,
  );
  return (await queue.getJob(job.id as string)) as Job;
}

describe('errores y reintentos con BullMQ', () => {
  it.each(['budget_exhausted', 'plan', 'auth', 'bad_request'] as const)(
    '%s: el job falla en el primer intento, sin reintentos',
    async (code) => {
      const job = await runFailing(new MarketDataError(code, `fallo ${code}`));

      expect(await job.getState()).toBe('failed');
      expect(job.attemptsMade).toBe(1);
      expect(job.failedReason).toContain(code);
      expect(attemptsSeen).toEqual([1]);
    },
  );

  it.each(['rate_limit', 'network'] as const)(
    '%s: el job queda esperando el backoff de 30 s para reintentar',
    async (code) => {
      const job = await runFailing(new MarketDataError(code, `fallo ${code}`));

      expect(await job.getState()).toBe('delayed');
      expect(job.attemptsMade).toBe(1);
      expect(job.opts.attempts).toBe(3);
      expect(job.opts.backoff).toEqual({ type: 'exponential', delay: 30_000 });
      const [delayed] = await queue.getDelayed();
      const waitMs = (delayed?.timestamp ?? 0) + (delayed?.delay ?? 0) - Date.now();
      expect(waitMs).toBeGreaterThan(25_000);
      expect(waitMs).toBeLessThanOrEqual(30_500);
    },
  );

  it('un error ajeno al proveedor (por ejemplo, la BD) también se reintenta', async () => {
    const job = await runFailing(new Error('Can not reach database'));

    expect(await job.getState()).toBe('delayed');
  });
});
