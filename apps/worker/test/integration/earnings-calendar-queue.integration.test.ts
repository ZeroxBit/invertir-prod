import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EARNINGS_CALENDAR_JOB_NAMES } from '../../src/constants';
import {
  BullEarningsCalendarQueue,
  EARNINGS_CALENDAR_EVERY_MS,
  EARNINGS_CALENDAR_JOB_OPTIONS,
  EARNINGS_CALENDAR_PASS_JOB_ID,
  EARNINGS_CALENDAR_SCHEDULER_ID,
} from '../../src/earnings-calendar/queue-port';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { TEST_REDIS_URL } from './constants';
import { createRedis, resetRedis, waitFor } from './helpers';

/** La cola del calendario con BullMQ de verdad y las opciones de producción: la pasada única y el job periódico. */
const QUEUE = 'earnings-calendar-queue-port-test';
const connection = parseRedisUrl(TEST_REDIS_URL);

let redis: Redis;
let queue: Queue;
let port: BullEarningsCalendarQueue;

beforeAll(async () => {
  redis = createRedis();
  await resetRedis(redis);
  queue = new Queue(QUEUE, { connection });
  port = new BullEarningsCalendarQueue(queue);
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

describe('BullEarningsCalendarQueue', () => {
  it('una sola pasada esperando como mucho: la segunda se ignora', async () => {
    expect(await port.enqueuePass()).toBe(true);
    expect(await port.enqueuePass()).toBe(false);

    const job = await queue.getJob(EARNINGS_CALENDAR_PASS_JOB_ID);
    expect(job?.name).toBe(EARNINGS_CALENDAR_JOB_NAMES.sync);
    expect(await queue.getWaitingCount()).toBe(1);
  });

  it('el job lleva 3 intentos con backoff exponencial de 30 s, y se borra al terminar', async () => {
    await port.enqueuePass();

    const job = await queue.getJob(EARNINGS_CALENDAR_PASS_JOB_ID);

    expect(job?.opts.attempts).toBe(3);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 30_000 });
    expect(job?.opts.removeOnComplete).toBe(true);
    expect(job?.opts.removeOnFail).toBe(true);
    expect(EARNINGS_CALENDAR_JOB_OPTIONS.attempts).toBe(3);
  });

  it('al terminar el job, la cola queda libre para una pasada nueva', async () => {
    await port.enqueuePass();
    const worker = new Worker(QUEUE, async () => 'ok', { connection, concurrency: 1 });
    try {
      await worker.waitUntilReady();
      await waitFor(
        'job terminado y borrado',
        async () => (await queue.getJob(EARNINGS_CALENDAR_PASS_JOB_ID)) === undefined || undefined,
      );
    } finally {
      await worker.close();
    }

    expect(await port.enqueuePass()).toBe(true);
  });

  it('un job a la espera de su reintento también cuenta como "ya hay uno"', async () => {
    await port.enqueuePass();
    const failing = new Worker(
      QUEUE,
      async () => {
        throw new Error('falla');
      },
      { connection, concurrency: 1 },
    );
    try {
      await failing.waitUntilReady();
      await waitFor(
        'job en espera de reintento',
        async () => (await queue.getDelayedCount()) === 1 || undefined,
      );
    } finally {
      await failing.close();
    }

    expect(await port.enqueuePass()).toBe(false);
  });

  it('registra el job periódico cada 60 minutos, sin duplicarlo ni lanzarlo al registrarlo', async () => {
    await port.ensureScheduler();
    const first = await queue.getJobScheduler(EARNINGS_CALENDAR_SCHEDULER_ID);
    await port.ensureScheduler();
    await port.ensureScheduler();

    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: EARNINGS_CALENDAR_SCHEDULER_ID,
      name: EARNINGS_CALENDAR_JOB_NAMES.sync,
      every: EARNINGS_CALENDAR_EVERY_MS,
      next: first?.next, // un reinicio no mueve la próxima ejecución
    });
    expect(EARNINGS_CALENDAR_EVERY_MS).toBe(60 * 60_000);
    // No se ejecuta al registrarlo: espera a su hora.
    expect(await queue.getWaitingCount()).toBe(0);
    expect(await queue.getDelayedCount()).toBe(1);
    const [delayed] = await queue.getDelayed();
    expect(delayed?.opts.attempts).toBe(3);
  });

  it('si el intervalo cambió, vuelve a registrar el job periódico con el nuevo', async () => {
    await queue.upsertJobScheduler(
      EARNINGS_CALENDAR_SCHEDULER_ID,
      { every: 60_000 },
      { name: EARNINGS_CALENDAR_JOB_NAMES.sync, data: {} },
    );

    await port.ensureScheduler();

    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]?.every).toBe(EARNINGS_CALENDAR_EVERY_MS);
  });
});
