import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BullQueuePort } from '../../src/jobs/queue-port';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { TEST_REDIS_URL } from './constants';
import { createRedis, resetRedis, waitFor } from './helpers';

/**
 * Los jobs periódicos por intervalo no deben lanzarse otra vez en cada reinicio del worker (con
 * `upsertJobScheduler` sí lo hacen); los de cron esperan siempre a su hora.
 */
const QUEUE = 'market-data-port-test';
const connection = parseRedisUrl(TEST_REDIS_URL);
const HOUR_MS = 3_600_000;

let redis: Redis;
let queue: Queue;
let worker: Worker;
let port: BullQueuePort;
let processed: string[];

beforeAll(async () => {
  redis = createRedis();
  await resetRedis(redis);
  queue = new Queue(QUEUE, { connection });
  port = new BullQueuePort(queue);
  worker = new Worker(
    QUEUE,
    async (job) => {
      processed.push(job.name);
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
  processed = [];
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 600));

describe('BullQueuePort.ensureScheduler', () => {
  it('por intervalo: lanza el primer job al crearlo y NO otra vez al repetir el registro (reinicio)', async () => {
    await port.ensureScheduler('quotes-poll', { every: HOUR_MS }, { name: 'quotes-poll' });
    await waitFor('el primer job', async () => processed.length === 1 || undefined);
    await waitFor(
      'el siguiente job, en espera',
      async () => (await queue.getDelayedCount()) === 1 || undefined,
    );

    await port.ensureScheduler('quotes-poll', { every: HOUR_MS }, { name: 'quotes-poll' });
    await settle();

    expect(processed).toEqual(['quotes-poll']);
    expect(await queue.getWaitingCount()).toBe(0);
    expect(await queue.getDelayedCount()).toBe(1);
  });

  it('por intervalo: si cambia el intervalo, se actualiza SIN lanzar una ejecución inmediata', async () => {
    await port.ensureScheduler('quotes-poll', { every: HOUR_MS }, { name: 'quotes-poll' });
    await waitFor('el primer job', async () => processed.length === 1 || undefined);

    await port.ensureScheduler('quotes-poll', { every: HOUR_MS / 2 }, { name: 'quotes-poll' });
    await settle();

    // Ni una ejecución nueva ni un job en espera: el siguiente llega pasado el nuevo intervalo.
    expect(processed).toEqual(['quotes-poll']);
    expect(await queue.getWaitingCount()).toBe(0);
    const scheduler = await queue.getJobScheduler('quotes-poll');
    expect(scheduler?.every).toBe(HOUR_MS / 2);
    const [next] = await queue.getDelayed();
    const waitMs = (next?.timestamp ?? 0) + (next?.delay ?? 0) - Date.now();
    expect(waitMs).toBeGreaterThan(HOUR_MS / 2 - 5000);
    expect(waitMs).toBeLessThanOrEqual(HOUR_MS / 2);
  });

  it('por intervalo: tras cambiar el intervalo el job sigue repitiéndose con el nuevo', async () => {
    await port.ensureScheduler('quotes-poll', { every: HOUR_MS }, { name: 'quotes-poll' });
    await waitFor('el primer job', async () => processed.length === 1 || undefined);

    await port.ensureScheduler('quotes-poll', { every: 1200 }, { name: 'quotes-poll' });
    expect(processed).toHaveLength(1);

    // Pasado el nuevo intervalo corre, y vuelve a correr cada 1,2 s.
    await waitFor('tres ejecuciones', async () => processed.length >= 3 || undefined, 15_000);
  });

  it('por intervalo: reducir el intervalo (menos seguidos) tampoco lanza nada al instante', async () => {
    await port.ensureScheduler('quotes-poll', { every: HOUR_MS }, { name: 'quotes-poll' });
    await waitFor('el primer job', async () => processed.length === 1 || undefined);

    await port.ensureScheduler('quotes-poll', { every: HOUR_MS / 4 }, { name: 'quotes-poll' });
    await settle();

    expect(processed).toHaveLength(1);
    expect((await queue.getJobScheduler('quotes-poll'))?.every).toBe(HOUR_MS / 4);
  });

  it('con cron: no lanza nada hasta su hora, también al repetir el registro', async () => {
    const template = { name: 'catalog-sync' as const };
    await port.ensureScheduler('catalog-sync', { pattern: '0 6 * * *', tz: 'UTC' }, template);
    await port.ensureScheduler('catalog-sync', { pattern: '0 6 * * *', tz: 'UTC' }, template);
    await settle();

    expect(processed).toEqual([]);
    expect(await queue.getDelayedCount()).toBe(1);
    const scheduler = await queue.getJobScheduler('catalog-sync');
    expect(scheduler).toMatchObject({ pattern: '0 6 * * *', tz: 'UTC' });
  });

  it('guarda los datos del job (por ejemplo, el ámbito de daily-sync)', async () => {
    await port.ensureScheduler(
      'daily-sync-irish',
      { pattern: '0 7 * * *', tz: 'UTC' },
      { name: 'daily-sync', data: { scope: 'irish' } },
    );

    const [job] = await queue.getDelayed();
    expect(job?.name).toBe('daily-sync');
    expect(job?.data).toEqual({ scope: 'irish' });
    expect(job?.opts.attempts).toBe(3);
  });
});
