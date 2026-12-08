import { MockMarketDataProvider } from '@invertir/market-data';
import type { FavoritesEvent } from '@invertir/shared';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseWorkerConfig } from '../../src/config/env.schema';
import { SettingsCatalogKindStore } from '../../src/data-kind/catalog-kind';
import { PrismaCandleStore } from '../../src/db/candle.store';
import { PrismaAlertStore } from '../../src/db/alert.store';
import { PrismaFavoriteStore } from '../../src/db/favorite.store';
import { PrismaInstrumentStore } from '../../src/db/instrument.store';
import { PrismaPortfolioStore } from '../../src/db/portfolio.store';
import { PrismaQuoteStore } from '../../src/db/quote.store';
import { PrismaSettingsStore } from '../../src/db/settings.store';
import { JOB_NAMES } from '../../src/constants';
import { BackfillHandler } from '../../src/jobs/handlers/backfill.handler';
import { CatalogSyncHandler } from '../../src/jobs/handlers/catalog-sync.handler';
import { RedisDailySyncMarker } from '../../src/jobs/daily-sync-marker';
import { DailySyncHandler } from '../../src/jobs/handlers/daily-sync.handler';
import { IntradaySyncHandler } from '../../src/jobs/handlers/intraday-sync.handler';
import { QuotesPollHandler } from '../../src/jobs/handlers/quotes-poll.handler';
import { JobRunner } from '../../src/jobs/job-runner';
import { BullQueuePort } from '../../src/jobs/queue-port';
import { RedisHistoryRetryGuard } from '../../src/jobs/history-retry-guard';
import { RedisQuoteSink } from '../../src/jobs/quote-sink';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { openQuantities } from '../../src/portfolio/open-quantities';
import { RedisChannelSubscription } from '../../src/redis/channel-subscription';
import { parseRedisUrl } from '../../src/redis/redis-options';
import {
  TrackingWatcher,
  favoritesChannel,
  trackingChannel,
} from '../../src/tracking/tracking-watcher';
import { TrackingState } from '../../src/tracking/tracking-state';
import { TrackingService } from '../../src/tracking/tracking.service';
import { recordingLogger } from '../helpers/fakes';
import { TEST_CHANNELS, TEST_DATABASE_URL, TEST_REDIS_URL } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

/**
 * El worker sigue los favoritos sin reiniciar: la API publica en `favorites` y el worker recalcula
 * los seguidos, carga el histórico del nuevo y pide su cotización. BD `invertir_test_worker`, Redis
 * índice 1, BullMQ y el proveedor mock con el reloj fijo dentro de la sesión de EE.UU.
 */
const IN_SESSION = new Date('2026-11-30T16:00:00Z');
const QUEUE = 'market-data-favorites-test';
const CONNECTION_NAME = 'worker-favorites-test';
const TRACKING_CONNECTION_NAME = 'worker-tracking-test';
const connection = parseRedisUrl(TEST_REDIS_URL);

let prisma: PrismaService;
let redis: Redis;
let queue: Queue;
let worker: Worker;
let watcher: TrackingWatcher;
let service: TrackingService;
let state: TrackingState;

async function count(sql: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(sql);
  return rows[0]?.n ?? 0;
}

const isTracked = async (symbol: string): Promise<boolean> =>
  (await count(
    `SELECT count(*)::int AS n FROM instruments WHERE symbol = '${symbol}' AND is_tracked`,
  )) === 1;

const candles = (table: 'candles_1d' | 'candles_1m', symbol: string) =>
  count(
    `SELECT count(*)::int AS n FROM ${table} c JOIN instruments i ON i.id = c.instrument_id WHERE i.symbol = '${symbol}'`,
  );

async function addFavorite(symbol: string, position = 0): Promise<void> {
  await prisma.$executeRawUnsafe(
    `INSERT INTO favorites (instrument_id, position) SELECT id, ${position} FROM instruments WHERE symbol = '${symbol}'`,
  );
}

async function removeFavorite(symbol: string): Promise<void> {
  await prisma.$executeRawUnsafe(
    `DELETE FROM favorites WHERE instrument_id = (SELECT id FROM instruments WHERE symbol = '${symbol}')`,
  );
}

/** Lo que publica la API tras cada cambio. */
async function publish(action: FavoritesEvent['action'], symbol: string): Promise<void> {
  const event: FavoritesEvent = { action, symbol, at: new Date().toISOString() };
  await redis.publish(TEST_CHANNELS.favorites, JSON.stringify(event));
}

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  await resetDatabase(prisma);
  await resetRedis(redis);

  const config = parseWorkerConfig({
    DATABASE_URL: TEST_DATABASE_URL,
    REDIS_URL: TEST_REDIS_URL,
    MARKET_DATA_PROVIDER: 'mock',
    TRACKED_SYMBOLS: 'AAPL',
    TRACK_IRISH_ETFS: 'false',
  });
  state = new TrackingState(config);

  const now = () => IN_SESSION;
  const provider = new MockMarketDataProvider({ now });
  const instruments = new PrismaInstrumentStore(prisma);
  const candleStore = new PrismaCandleStore(prisma);
  const quoteStore = new PrismaQuoteStore(prisma);
  const sink = new RedisQuoteSink(redis, quoteStore, now, TEST_CHANNELS.quotes);
  const logger = recordingLogger();
  const context = { logger, now, isStopping: () => false };

  queue = new Queue(QUEUE, { connection });
  const port = new BullQueuePort(queue);
  const runner = new JobRunner(
    {
      [JOB_NAMES.catalogSync]: new CatalogSyncHandler({
        ...context,
        provider,
        instruments,
        getTrackedSymbols: () => state.symbols,
        enqueue: (name, data) => port.add(name, data),
        recalculateTracking: () => service.recalculate('catalog-sync'),
        catalogKind: new SettingsCatalogKindStore(new PrismaSettingsStore(prisma), logger),
        dataKind: 'mock',
      }),
      [JOB_NAMES.backfill]: new BackfillHandler({
        ...context,
        provider,
        candles: candleStore,
        getDailyOnlySymbols: () => state.dailyOnly,
        getHistoryOnlySymbols: () => state.historyOnly,
        retryGuard: new RedisHistoryRetryGuard(redis, logger),
        portfolio: new PrismaPortfolioStore(prisma, openQuantities, logger),
      }),
      [JOB_NAMES.quotesPoll]: new QuotesPollHandler({
        ...context,
        provider,
        instruments,
        quotes: quoteStore,
        sink,
        getStaleAfterSeconds: () => state.quoteIntervalSeconds,
      }),
      [JOB_NAMES.intradaySync]: new IntradaySyncHandler({
        ...context,
        provider,
        instruments,
        candles: candleStore,
      }),
      [JOB_NAMES.dailySync]: new DailySyncHandler({
        ...context,
        provider,
        instruments,
        candles: candleStore,
        sink,
        getDailyOnlySymbols: () => state.dailyOnly,
        marker: new RedisDailySyncMarker(redis, logger),
        dataKind: 'mock',
        retryGuard: new RedisHistoryRetryGuard(redis, logger),
      }),
    },
    logger,
  );
  worker = new Worker(
    QUEUE,
    (job: Job) =>
      runner.run(job.name, job.data, {
        attempt: job.attemptsMade + 1,
        attempts: job.opts.attempts ?? 1,
      }),
    { connection, concurrency: 1 },
  );

  service = new TrackingService(
    config,
    state,
    new PrismaFavoriteStore(prisma),
    new PrismaPortfolioStore(prisma, openQuantities, logger),
    new PrismaAlertStore(prisma),
    instruments,
    port,
    redis,
  );
  service.logger = recordingLogger();

  // Catálogo del mock y estado inicial (AAPL seguido), como en el arranque del worker.
  await instruments.upsertCatalog(await provider.listInstruments(), new Set(['AAPL']));
  await service.recalculate('arranque', { enqueue: false, reschedule: false });

  watcher = new TrackingWatcher({
    channels: [
      favoritesChannel(
        new RedisChannelSubscription(TEST_REDIS_URL, TEST_CHANNELS.favorites, CONNECTION_NAME),
      ),
      trackingChannel(
        new RedisChannelSubscription(
          TEST_REDIS_URL,
          TEST_CHANNELS.tracking,
          TRACKING_CONNECTION_NAME,
        ),
      ),
    ],
    tracking: service,
    logger,
    isStopping: () => false,
    coalesceMs: 150,
    refreshMs: 3_600_000,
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

beforeEach(async () => {
  await prisma.$executeRawUnsafe('DELETE FROM favorites');
  await service.recalculate('prueba', { enqueue: false, reschedule: false });
});

describe('el worker sigue los favoritos (BD, Redis y BullMQ reales)', () => {
  it('un evento publicado añade el seguido, carga sus velas y su cotización, y marca is_tracked', async () => {
    expect(await isTracked('AMD')).toBe(false);
    expect(await candles('candles_1d', 'AMD')).toBe(0);

    await addFavorite('AMD');
    await publish('added', 'AMD');

    await waitFor('AMD seguido', async () => (await isTracked('AMD')) || undefined);
    await waitFor(
      'velas y cotización de AMD',
      async () =>
        ((await candles('candles_1d', 'AMD')) > 0 &&
          (await candles('candles_1m', 'AMD')) > 0 &&
          (await redis.get('quote:AMD'))) ||
        undefined,
    );

    expect(state.symbols).toContain('AMD');
    expect(state.favorites).toEqual(['AMD']);
    expect(JSON.parse((await redis.get('quote:AMD')) as string).symbol).toBe('AMD');
    expect(
      await count(
        `SELECT count(*)::int AS n FROM quotes_latest q JOIN instruments i ON i.id = q.instrument_id WHERE i.symbol = 'AMD'`,
      ),
    ).toBe(1);
  });

  it('quitar el favorito lo desmarca, pero sus velas se conservan', async () => {
    await addFavorite('AMD');
    await publish('added', 'AMD');
    await waitFor('AMD seguido', async () => (await isTracked('AMD')) || undefined);
    const dailyBefore = await candles('candles_1d', 'AMD');

    await removeFavorite('AMD');
    await publish('removed', 'AMD');

    await waitFor('AMD sin seguir', async () => !(await isTracked('AMD')) || undefined);
    expect(state.symbols).not.toContain('AMD');
    expect(await candles('candles_1d', 'AMD')).toBe(dailyBefore);
    expect(dailyBefore).toBeGreaterThan(0);
  });

  it('un símbolo de TRACKED_SYMBOLS sigue seguido aunque se quite de favoritos', async () => {
    await addFavorite('AAPL');
    await publish('added', 'AAPL');
    await new Promise((resolve) => setTimeout(resolve, 500));
    await removeFavorite('AAPL');
    await publish('removed', 'AAPL');
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(await isTracked('AAPL')).toBe(true);
  });

  it('agrupa los avisos seguidos en un solo recálculo', async () => {
    const recalculate = vi.spyOn(service, 'recalculate');
    await addFavorite('KO');

    await publish('added', 'KO');
    await publish('removed', 'KO');
    await publish('added', 'KO');
    await waitFor('KO seguido', async () => (await isTracked('KO')) || undefined);
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(recalculate).toHaveBeenCalledTimes(1);
    recalculate.mockRestore();
  });

  it('ignora los avisos de reordenación y los mensajes inválidos', async () => {
    const recalculate = vi.spyOn(service, 'recalculate');

    await redis.publish(
      TEST_CHANNELS.favorites,
      JSON.stringify({ action: 'reordered', at: new Date().toISOString() }),
    );
    await redis.publish(TEST_CHANNELS.favorites, 'no es json');
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(recalculate).not.toHaveBeenCalled();
    recalculate.mockRestore();
  });

  it('tras reconectar recalcula una vez por si se perdió un aviso', async () => {
    const recalculate = vi.spyOn(service, 'recalculate');
    // El favorito se añade SIN aviso (se «pierde» el mensaje) y se cae la conexión del suscriptor.
    await addFavorite('DIS');
    const list = (await redis.client('LIST')) as string;
    const line = list.split('\n').find((entry) => entry.includes(`name=${CONNECTION_NAME}`));
    const id = /\bid=(\d+)/.exec(line ?? '')?.[1];
    expect(id).toBeDefined();
    await redis.client('KILL', 'ID', id as string);

    await waitFor('DIS seguido tras reconectar', async () => (await isTracked('DIS')) || undefined);

    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate.mock.calls[0]?.[0]).toBe('reconexión');
    recalculate.mockRestore();

    // La suscripción se restableció: un aviso nuevo vuelve a funcionar.
    await removeFavorite('DIS');
    await publish('removed', 'DIS');
    await waitFor('DIS sin seguir', async () => !(await isTracked('DIS')) || undefined);
  });
});
