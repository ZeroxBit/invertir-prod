import { FUNDAMENTALS_REQUEST_CHANNEL, type FundamentalsRequest } from '@invertir/shared';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { FUNDAMENTALS_JOB_NAMES, type FundamentalsLoadData } from '../../src/constants';
import { FundamentalsDailyCheck } from '../../src/fundamentals/daily-check';
import { FundamentalsLoader } from '../../src/fundamentals/fundamentals-loader';
import { PrismaFundamentalsStore } from '../../src/fundamentals/fundamentals.store';
import { MSG_NOT_IN_SEC, MSG_NOT_STOCK } from '../../src/fundamentals/messages';
import { BullFundamentalsQueue } from '../../src/fundamentals/queue-port';
import { FundamentalsRequestWatcher } from '../../src/fundamentals/request-watcher';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { RedisChannelSubscription } from '../../src/redis/channel-subscription';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { recordingLogger } from '../helpers/fakes';
import {
  TEST_API_KEY,
  TEST_USER_AGENT,
  createFinnhubStub,
  createSecStub,
} from '../helpers/fundamentals';
import { TEST_REDIS_URL } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

/**
 * Una solicitud de la API (escrita en la BD y avisada por Redis) termina con filas en las 5 tablas
 * de fundamentales. BD `invertir_test_worker`, Redis índice 1, BullMQ real y los clientes REALES de la
 * SEC y de Finnhub alimentados por las fixtures de `packages/fundamentals` (sin red).
 */
const QUEUE = 'fundamentals-integration-test';
const connection = parseRedisUrl(TEST_REDIS_URL);

let prisma: PrismaService;
let redis: Redis;
let queue: Queue;
let worker: Worker;
let watcher: FundamentalsRequestWatcher;
let dailyCheck: FundamentalsDailyCheck;
let store: PrismaFundamentalsStore;
const logger = recordingLogger();

async function one<T>(sql: string, ...params: unknown[]): Promise<T | undefined> {
  const rows = await prisma.$queryRawUnsafe<T[]>(sql, ...params);
  return rows[0];
}

const count = async (sql: string): Promise<number> =>
  (await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`))?.n ?? 0;

const idOf = async (symbol: string): Promise<number> =>
  (await one<{ id: number }>('SELECT id FROM instruments WHERE symbol = $1', symbol))!.id;

/** Lo que hace la API al pedir la carga: escribe `requested_at` (y `pending` si no había datos). */
async function apiRequest(symbol: string): Promise<void> {
  const id = await idOf(symbol);
  await prisma.$executeRawUnsafe(
    `INSERT INTO fundamentals_status (instrument_id, status, requested_at)
     VALUES ($1, 'pending', now())
     ON CONFLICT (instrument_id) DO UPDATE SET requested_at = now()`,
    id,
  );
}

async function publish(symbol: string): Promise<void> {
  const request: FundamentalsRequest = { symbol, reason: 'missing', at: new Date().toISOString() };
  await redis.publish(FUNDAMENTALS_REQUEST_CHANNEL, JSON.stringify(request));
}

const statusOf = (symbol: string) =>
  one<{
    status: string;
    message: string | null;
    requested_at: Date | null;
    sec_fetched_at: Date | null;
    finnhub_fetched_at: Date | null;
    last_filed_at: Date | null;
  }>(
    `SELECT s.status::text, s.message, s.requested_at, s.sec_fetched_at, s.finnhub_fetched_at, s.last_filed_at
     FROM fundamentals_status s JOIN instruments i ON i.id = s.instrument_id WHERE i.symbol = $1`,
    symbol,
  );

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  await resetDatabase(prisma);
  await resetRedis(redis);
  await prisma.$executeRawUnsafe(`
    INSERT INTO instruments (symbol, name, exchange, type, currency, is_tracked) VALUES
      ('AAPL', 'Apple Inc.', 'NASDAQ', 'stock', 'USD', true),
      ('TSM', 'Taiwan Semiconductor', 'NYSE', 'stock', 'USD', false),
      ('ZZZZ', 'Desconocida', 'NYSE', 'stock', 'USD', false),
      ('SPY', 'SPDR S&P 500', 'NYSE', 'etf', 'USD', false)`);

  store = new PrismaFundamentalsStore(prisma);
  const sec = createSecStub().client;
  const finnhub = createFinnhubStub().client;
  const now = () => new Date();
  const loader = new FundamentalsLoader({ store, sec, finnhub, logger, now });

  queue = new Queue(QUEUE, { connection });
  const port = new BullFundamentalsQueue(queue);
  dailyCheck = new FundamentalsDailyCheck({ store, sec, finnhub, queue: port, logger, now });
  worker = new Worker(
    QUEUE,
    async (job: Job) => {
      if (job.name === FUNDAMENTALS_JOB_NAMES.daily) return dailyCheck.run();
      return loader.load(job.data as FundamentalsLoadData, {
        attempt: job.attemptsMade + 1,
        attempts: job.opts.attempts ?? 1,
      });
    },
    { connection, concurrency: 1 },
  );

  watcher = new FundamentalsRequestWatcher({
    subscription: new RedisChannelSubscription(
      TEST_REDIS_URL,
      FUNDAMENTALS_REQUEST_CHANNEL,
      'worker-fundamentals-test',
    ),
    store,
    queue: port,
    logger,
    pollMs: 500, // la recogida de la BD, mucho más a menudo que cada minuto
  });
  await watcher.start();
});

afterAll(async () => {
  await watcher.stop();
  await worker.close();
  await queue.close();
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(() => {
  logger.messages.length = 0;
});

describe('fundamentales de extremo a extremo (BD, Redis y BullMQ reales)', () => {
  it('una solicitud escrita en la BD y publicada termina con filas en las 5 tablas', async () => {
    await apiRequest('AAPL');
    await publish('AAPL');

    await waitFor(
      'AAPL ready',
      async () => (await statusOf('AAPL'))?.status === 'ready' || undefined,
    );

    const id = await idOf('AAPL');
    expect(await count(`company_profiles WHERE instrument_id = ${id}`)).toBe(1);
    expect(
      await count(`financial_statements WHERE instrument_id = ${id} AND period_type = 'annual'`),
    ).toBe(8);
    expect(
      await count(`financial_statements WHERE instrument_id = ${id} AND period_type = 'quarter'`),
    ).toBe(24);
    expect(await count(`earnings_reports WHERE instrument_id = ${id}`)).toBe(4);
    expect(await count(`analyst_recommendations WHERE instrument_id = ${id}`)).toBeGreaterThan(0);

    const status = (await statusOf('AAPL'))!;
    expect(status.message).toBeNull();
    expect(status.sec_fetched_at!.getTime()).toBeGreaterThanOrEqual(status.requested_at!.getTime());
    expect(status.finnhub_fetched_at).not.toBeNull();
    expect(status.last_filed_at?.toISOString()).toBe('2026-11-03T00:00:00.000Z');

    const profile = (await one<Record<string, unknown>>(
      `SELECT cik, legal_name, sic_code, industry, fiscal_year_end, ipo_date::text AS ipo_date,
              market_cap, shares_outstanding, beta FROM company_profiles WHERE instrument_id = $1`,
      id,
    ))!;
    expect(profile).toMatchObject({
      cik: '0000320193',
      legal_name: 'Apple Inc.',
      sic_code: '3571',
      industry: 'Technology',
      fiscal_year_end: '0925',
      ipo_date: '1980-12-12',
    });
    expect(Number(profile.market_cap)).toBeGreaterThan(1e12);
    expect(Number(profile.beta)).toBeGreaterThan(0);

    // El estado financiero se guarda como JSON con las partidas normalizadas.
    const latest = (await one<{
      period_end: string;
      derived: boolean;
      revenue: string | null;
      net: string | null;
      assets: string | null;
    }>(
      `SELECT period_end::text, derived, data->'income'->>'revenue' AS revenue,
              data->'income'->>'netIncome' AS net, data->'balance'->>'totalAssets' AS assets
       FROM financial_statements WHERE instrument_id = $1 AND period_type = 'annual'
       ORDER BY period_end DESC LIMIT 1`,
      id,
    ))!;
    expect(latest.period_end).toBe('2026-09-26');
    expect(Number(latest.revenue)).toBeGreaterThan(1e11);
    expect(Number(latest.assets)).toBeGreaterThan(1e11);
    expect(Number(latest.net)).toBeGreaterThan(1e10);

    // Los resultados de Finnhub quedan con el cierre fiscal de la SEC.
    const q4 = (await one<{ period_end: string; revenue_actual: number | null }>(
      `SELECT period_end::text, revenue_actual FROM earnings_reports
       WHERE instrument_id = $1 AND fiscal_year = 2026 AND fiscal_quarter = 4`,
      id,
    ))!;
    expect(q4.period_end).toBe('2026-09-26');
    expect(q4.revenue_actual).toBeGreaterThan(1e10);

    expect(logger.text('log')).toMatch(
      /AAPL cargado: 8 años, 24 trimestres, \d+ partidas de Finnhub/,
    );
  });

  it('una segunda carga es idempotente: mismas filas y la acción sigue en ready', async () => {
    const before = (await statusOf('AAPL'))!;
    const id = await idOf('AAPL');

    await apiRequest('AAPL'); // refresco de unos datos que ya están ready
    await publish('AAPL');
    await waitFor('segunda carga', async () => {
      const status = await statusOf('AAPL');
      return (status && status.sec_fetched_at! > before.sec_fetched_at!) || undefined;
    });

    expect((await statusOf('AAPL'))?.status).toBe('ready');
    expect(await count(`company_profiles WHERE instrument_id = ${id}`)).toBe(1);
    expect(
      await count(`financial_statements WHERE instrument_id = ${id} AND period_type = 'annual'`),
    ).toBe(8);
    expect(
      await count(`financial_statements WHERE instrument_id = ${id} AND period_type = 'quarter'`),
    ).toBe(24);
    expect(await count(`earnings_reports WHERE instrument_id = ${id}`)).toBe(4);
    expect(await count('fundamentals_status')).toBe(1);
  });

  it('un aviso repetido de una solicitud ya atendida no recarga nada', async () => {
    const before = (await statusOf('AAPL'))!;

    await publish('AAPL');
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const after = (await statusOf('AAPL'))!;
    expect(after.sec_fetched_at).toEqual(before.sec_fetched_at);
  });

  it('una solicitud sin aviso (Redis caído) se recoge de la BD', async () => {
    await apiRequest('TSM'); // sin publicar

    await waitFor(
      'TSM unavailable',
      async () => (await statusOf('TSM'))?.status === 'unavailable' || undefined,
    );

    const status = (await statusOf('TSM'))!;
    expect(status.message).toContain('IFRS');
    expect(status.sec_fetched_at).not.toBeNull();
    expect(await count(`financial_statements WHERE instrument_id = ${await idOf('TSM')}`)).toBe(0);
  });

  it('un ticker que la SEC no conoce y un ETF terminan en unavailable con su mensaje', async () => {
    await apiRequest('ZZZZ');
    await apiRequest('SPY');

    await waitFor(
      'ZZZZ y SPY',
      async () =>
        ((await statusOf('ZZZZ'))?.status === 'unavailable' &&
          (await statusOf('SPY'))?.status === 'unavailable') ||
        undefined,
    );

    expect((await statusOf('ZZZZ'))?.message).toBe(MSG_NOT_IN_SEC);
    expect((await statusOf('SPY'))?.message).toBe(MSG_NOT_STOCK);
  });

  it('un loading de más de 10 minutos se recupera', async () => {
    const id = await idOf('ZZZZ');
    await prisma.$executeRawUnsafe(
      `UPDATE fundamentals_status SET status = 'loading', message = NULL,
         updated_at = now() - interval '20 minutes' WHERE instrument_id = $1`,
      id,
    );

    await waitFor(
      'ZZZZ recuperada',
      async () => (await statusOf('ZZZZ'))?.status === 'unavailable' || undefined,
    );

    expect(logger.text('warn')).toContain('ZZZZ: llevaba más de 10 minutos cargando');
  });

  it('la comprobación diaria refresca Finnhub si no hay informe nuevo y recarga todo si lo hay', async () => {
    const id = await idOf('AAPL');
    const before = (await statusOf('AAPL'))!;

    // Sin informe nuevo: solo Finnhub (la SEC no se vuelve a descargar).
    await queueDaily();
    await waitFor('refresco de Finnhub', async () => {
      const status = await statusOf('AAPL');
      return (status && status.finnhub_fetched_at! > before.finnhub_fetched_at!) || undefined;
    });
    const afterFinnhub = (await statusOf('AAPL'))!;
    expect(afterFinnhub.sec_fetched_at).toEqual(before.sec_fetched_at);

    // Con un informe nuevo (last_filed_at anterior): recarga completa.
    await prisma.$executeRawUnsafe(
      `UPDATE fundamentals_status SET last_filed_at = '2026-10-01T00:00:00Z' WHERE instrument_id = $1`,
      id,
    );
    await queueDaily();
    await waitFor('recarga por informe nuevo', async () => {
      const status = await statusOf('AAPL');
      return (status && status.sec_fetched_at! > before.sec_fetched_at!) || undefined;
    });
    expect((await statusOf('AAPL'))?.last_filed_at?.toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(await count(`financial_statements WHERE instrument_id = ${id}`)).toBe(32);
  });

  it('un refresco que falla conserva ready y los datos, limpia la solicitud y no se reencola', async () => {
    const id = await idOf('AAPL');
    const before = (await statusOf('AAPL'))!;
    const failing = new FundamentalsLoader({
      store,
      sec: createSecStub({ failWith: 500 }).client,
      finnhub: createFinnhubStub().client,
      logger,
      now: () => new Date(),
    });
    await apiRequest('AAPL'); // la API vio los datos caducados y los pide otra vez
    expect(await store.listPending()).toContain('AAPL');

    const outcome = await failing.load(
      { symbol: 'AAPL', trigger: 'request' },
      { attempt: 3, attempts: 3 },
    );

    expect(outcome).toMatchObject({ status: 'ready', kept: true });
    const after = (await statusOf('AAPL'))!;
    expect(after).toMatchObject({ status: 'ready', message: null });
    expect(after.sec_fetched_at).toEqual(before.sec_fetched_at);
    expect(after.last_filed_at).toEqual(before.last_filed_at);
    expect(after.requested_at).toBeNull();
    expect(await store.listPending()).not.toContain('AAPL');
    expect(await count(`financial_statements WHERE instrument_id = ${id}`)).toBe(32);
    expect(await count(`company_profiles WHERE instrument_id = ${id}`)).toBe(1);
    // La recogida de cada minuto (aquí cada 0,5 s) tampoco lo reencola.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(logger.text('log')).not.toMatch(
      /Solicitudes de fundamentales recogidas de la BD: .*AAPL/,
    );
  });

  it('ni el correo del User-Agent ni la clave de Finnhub aparecen en los logs', () => {
    const everything = JSON.stringify(logger.messages);
    for (const secret of [TEST_USER_AGENT, 'persona.prueba@ejemplo.invalid', TEST_API_KEY]) {
      expect(everything).not.toContain(secret);
    }
  });
});

/** Lanza la comprobación diaria como lo haría el scheduler de las 08:00 UTC. */
async function queueDaily(): Promise<void> {
  await queue.add(FUNDAMENTALS_JOB_NAMES.daily, {}, { removeOnComplete: true, removeOnFail: true });
}
