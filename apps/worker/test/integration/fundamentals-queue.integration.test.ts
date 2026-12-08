import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  BullFundamentalsQueue,
  FUNDAMENTALS_JOB_OPTIONS,
  fundamentalsJobId,
} from '../../src/fundamentals/queue-port';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { TEST_REDIS_URL } from './constants';
import { createRedis, resetRedis, waitFor } from './helpers';

/** La cola de fundamentales con BullMQ de verdad: un job por símbolo y la comprobación de las 08:00 UTC. */
const QUEUE = 'fundamentals-queue-port-test';
const connection = parseRedisUrl(TEST_REDIS_URL);

let redis: Redis;
let queue: Queue;
let port: BullFundamentalsQueue;

beforeAll(async () => {
  redis = createRedis();
  await resetRedis(redis);
  queue = new Queue(QUEUE, { connection });
  port = new BullFundamentalsQueue(queue);
});

afterAll(async () => {
  await queue.close();
  await resetRedis(redis);
  await redis.quit();
});

beforeEach(async () => {
  await queue.obliterate({ force: true });
});

describe('BullFundamentalsQueue', () => {
  it('un job por símbolo como mucho a la vez: el segundo se ignora', async () => {
    expect(await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' })).toBe(true);
    expect(await port.enqueueLoad({ symbol: 'AAPL', trigger: 'daily' })).toBe(false);
    expect(await port.enqueueLoad({ symbol: 'MSFT', trigger: 'request' })).toBe(true);

    const jobs = await queue.getJobs(['wait', 'delayed', 'active']);
    expect(jobs.map((job) => job.id).sort()).toEqual([
      fundamentalsJobId('AAPL'),
      fundamentalsJobId('MSFT'),
    ]);
    // El primero manda: conserva su motivo
    expect((await queue.getJob(fundamentalsJobId('AAPL')))?.data).toEqual({
      symbol: 'AAPL',
      trigger: 'request',
    });
  });

  it('el job lleva 3 intentos con backoff exponencial', async () => {
    await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' });

    const job = await queue.getJob(fundamentalsJobId('AAPL'));

    expect(job?.opts.attempts).toBe(3);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 10_000 });
    expect(FUNDAMENTALS_JOB_OPTIONS.removeOnComplete).toBe(true);
  });

  it('al terminar el job, el símbolo queda libre para una carga nueva', async () => {
    await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' });
    const worker = new Worker(QUEUE, async () => 'ok', { connection, concurrency: 1 });
    try {
      await waitFor(
        'job terminado y borrado',
        async () => (await queue.getJob(fundamentalsJobId('AAPL'))) === undefined || undefined,
      );
    } finally {
      await worker.close();
    }

    expect(await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' })).toBe(true);
  });

  it('un job a la espera de su reintento también cuenta como "ya hay uno"', async () => {
    await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' });
    const failing = new Worker(
      QUEUE,
      async () => {
        throw new Error('falla');
      },
      { connection, concurrency: 1 },
    );
    try {
      await waitFor(
        'job en espera de reintento',
        async () => (await queue.getDelayedCount()) === 1 || undefined,
      );
    } finally {
      await failing.close();
    }

    expect(await port.enqueueLoad({ symbol: 'AAPL', trigger: 'daily' })).toBe(false);
  });

  it('registra la comprobación diaria a las 08:00 UTC, sin duplicarla', async () => {
    await port.ensureDailyCheck();
    await port.ensureDailyCheck();

    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: 'fundamentals-daily',
      name: 'fundamentals-daily',
      pattern: '0 8 * * *',
      tz: 'UTC',
    });
    // No se ejecuta al registrarla: espera a su hora.
    expect(await queue.getWaitingCount()).toBe(0);
    expect(await queue.getDelayedCount()).toBe(1);
  });
});
