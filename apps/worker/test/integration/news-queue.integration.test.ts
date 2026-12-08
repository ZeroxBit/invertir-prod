import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { NEWS_JOB_NAMES } from '../../src/constants';
import {
  BullNewsQueue,
  NEWS_FEEDS_EVERY_MS,
  NEWS_FEEDS_PASS_JOB_ID,
  NEWS_FEEDS_SCHEDULER_ID,
  NEWS_JOB_OPTIONS,
  newsLoadJobId,
} from '../../src/news/queue-port';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { TEST_REDIS_URL } from './constants';
import { createRedis, resetRedis, waitFor } from './helpers';

/** La cola de noticias con BullMQ de verdad y las opciones de producción: un job por símbolo y el job periódico. */
const QUEUE = 'news-queue-port-test';
const connection = parseRedisUrl(TEST_REDIS_URL);

let redis: Redis;
let queue: Queue;
let port: BullNewsQueue;

beforeAll(async () => {
  redis = createRedis();
  await resetRedis(redis);
  queue = new Queue(QUEUE, { connection });
  port = new BullNewsQueue(queue);
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await resetRedis(redis);
  await redis.quit();
});

beforeEach(async () => {
  await queue.obliterate({ force: true });
});

describe('BullNewsQueue', () => {
  it('un job por símbolo como mucho a la vez: el segundo se ignora', async () => {
    expect(await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' })).toBe(true);
    expect(await port.enqueueLoad({ symbol: 'AAPL', trigger: 'recovery' })).toBe(false);
    expect(await port.enqueueLoad({ symbol: 'MSFT', trigger: 'request' })).toBe(true);

    const jobs = await queue.getJobs(['wait', 'delayed', 'active']);
    expect(jobs.map((job) => job.id).sort()).toEqual([
      newsLoadJobId('AAPL'),
      newsLoadJobId('MSFT'),
    ]);
    expect(jobs.every((job) => job.name === NEWS_JOB_NAMES.load)).toBe(true);
    // El primero manda: conserva su motivo.
    expect((await queue.getJob(newsLoadJobId('AAPL')))?.data).toEqual({
      symbol: 'AAPL',
      trigger: 'request',
    });
  });

  it('el job lleva 3 intentos con backoff exponencial de 5 s, y se borra al terminar', async () => {
    await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' });

    const job = await queue.getJob(newsLoadJobId('AAPL'));

    expect(job?.opts.attempts).toBe(3);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 5000 });
    expect(NEWS_JOB_OPTIONS.removeOnComplete).toBe(true);
    expect(NEWS_JOB_OPTIONS.removeOnFail).toBe(true);
    expect(job?.opts.removeOnComplete).toBe(true);
  });

  it('al terminar el job, el símbolo queda libre para una descarga nueva', async () => {
    await port.enqueueLoad({ symbol: 'AAPL', trigger: 'request' });
    const worker = new Worker(QUEUE, async () => 'ok', { connection, concurrency: 1 });
    try {
      await waitFor(
        'job terminado y borrado',
        async () => (await queue.getJob(newsLoadJobId('AAPL'))) === undefined || undefined,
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

    expect(await port.enqueueLoad({ symbol: 'AAPL', trigger: 'recovery' })).toBe(false);
  });

  it('una sola pasada de categorías generales esperando: la segunda se ignora', async () => {
    expect(await port.enqueueFeedsPass()).toBe(true);
    expect(await port.enqueueFeedsPass()).toBe(false);

    const job = await queue.getJob(NEWS_FEEDS_PASS_JOB_ID);
    expect(job?.name).toBe(NEWS_JOB_NAMES.feeds);
    expect(job?.opts.attempts).toBe(3);
    expect(await queue.getWaitingCount()).toBe(1);
  });

  it('registra el job periódico cada NEWS_FEED_INTERVAL_MINUTES, sin duplicarlo ni lanzarlo al registrarlo', async () => {
    await port.ensureFeedsScheduler();
    const first = await queue.getJobScheduler(NEWS_FEEDS_SCHEDULER_ID);
    await port.ensureFeedsScheduler();
    await port.ensureFeedsScheduler();

    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: NEWS_FEEDS_SCHEDULER_ID,
      name: NEWS_JOB_NAMES.feeds,
      every: NEWS_FEEDS_EVERY_MS,
      next: first?.next, // un reinicio no mueve la próxima ejecución
    });
    expect(NEWS_FEEDS_EVERY_MS).toBe(10 * 60_000);
    // No se ejecuta al registrarlo: espera a su hora.
    expect(await queue.getWaitingCount()).toBe(0);
    expect(await queue.getDelayedCount()).toBe(1);
    const [delayed] = await queue.getDelayed();
    expect(delayed?.opts.attempts).toBe(3);
  });

  it('si el intervalo cambió, vuelve a registrar el job periódico con el nuevo', async () => {
    await queue.upsertJobScheduler(
      NEWS_FEEDS_SCHEDULER_ID,
      { every: 60_000 },
      { name: NEWS_JOB_NAMES.feeds, data: {} },
    );

    await port.ensureFeedsScheduler();

    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]?.every).toBe(NEWS_FEEDS_EVERY_MS);
  });
});
