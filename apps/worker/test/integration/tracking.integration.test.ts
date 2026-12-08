import { MarketDataError, MockMarketDataProvider } from '@invertir/market-data';
import type { TrackingEvent } from '@invertir/shared';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseWorkerConfig } from '../../src/config/env.schema';
import { PrismaAlertStore } from '../../src/db/alert.store';
import { SettingsCatalogKindStore } from '../../src/data-kind/catalog-kind';
import { PrismaCandleStore } from '../../src/db/candle.store';
import { PrismaFavoriteStore } from '../../src/db/favorite.store';
import { PrismaInstrumentStore } from '../../src/db/instrument.store';
import { PrismaPortfolioStore } from '../../src/db/portfolio.store';
import { PrismaQuoteStore } from '../../src/db/quote.store';
import { PrismaSettingsStore } from '../../src/db/settings.store';
import { BackfillHandler } from '../../src/jobs/handlers/backfill.handler';
import { CatalogSyncHandler } from '../../src/jobs/handlers/catalog-sync.handler';
import { RedisDailySyncMarker } from '../../src/jobs/daily-sync-marker';
import { DailySyncHandler } from '../../src/jobs/handlers/daily-sync.handler';
import { IntradaySyncHandler } from '../../src/jobs/handlers/intraday-sync.handler';
import { QuotesPollHandler } from '../../src/jobs/handlers/quotes-poll.handler';
import { gapLimit } from '../../src/jobs/daily-gap';
import { RedisHistoryRetryGuard } from '../../src/jobs/history-retry-guard';
import { RedisQuoteSink } from '../../src/jobs/quote-sink';
import { openQuantities } from '../../src/portfolio/open-quantities';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { RedisChannelSubscription } from '../../src/redis/channel-subscription';
import {
  TrackingWatcher,
  favoritesChannel,
  trackingChannel,
} from '../../src/tracking/tracking-watcher';
import { TrackingState } from '../../src/tracking/tracking-state';
import { TrackingService } from '../../src/tracking/tracking.service';
import { FakeQueue, SpyProvider, recordingLogger } from '../helpers/fakes';
import { TEST_CHANNELS, TEST_DATABASE_URL, TEST_REDIS_URL } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

const TEST_FAVORITES_CHANNEL = TEST_CHANNELS.favorites;
const TEST_TRACKING_CHANNEL = TEST_CHANNELS.tracking;

/**
 * Seguimiento ampliado (Fase 5): posiciones abiertas, alertas activas y pares de divisas solo con vela
 * diaria, con la BD `invertir_test_worker` y el Redis índice 1, el proveedor mock y los handlers reales.
 * El reloj va fijo dentro de la sesión de EE.UU. (lunes 2026-11-30, 11:00 en Nueva York).
 */
const IN_SESSION = new Date('2026-11-30T16:00:00Z');

let prisma: PrismaService;
let redis: Redis;
let state: TrackingState;
let service: TrackingService;
let queue: FakeQueue;
let provider: SpyProvider;
let watcher: TrackingWatcher;
let backfill: BackfillHandler;
/** Otro `backfill` con su propio freno de reintentos: es lo que hay tras reiniciar el worker. */
let restartedBackfill: () => BackfillHandler;
let catalogSync: CatalogSyncHandler;
let portfolioStore: PrismaPortfolioStore;
let quotesPoll: QuotesPollHandler;
let intraday: IntradaySyncHandler;
let dailySync: DailySyncHandler;
/** Reloj de los handlers y del proveedor: por defecto dentro de la sesión; algunos tests lo cierran. */
let clock = IN_SESSION;

async function count(sql: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(sql);
  return rows[0]?.n ?? 0;
}

const isTracked = async (symbol: string): Promise<boolean> =>
  (await count(
    `SELECT count(*)::int AS n FROM instruments WHERE symbol = '${symbol}' AND is_tracked`,
  )) === 1;

const candleCount = (table: 'candles_1d' | 'candles_1m', symbol: string) =>
  count(
    `SELECT count(*)::int AS n FROM ${table} c JOIN instruments i ON i.id = c.instrument_id WHERE i.symbol = '${symbol}'`,
  );

/** Lo que el proveedor recibió de `getCandles` para un símbolo, como `intervalo:límite`. */
const callsFor = (symbol: string) =>
  provider.calls.getCandles
    .filter((call) => call.symbol === symbol)
    .map((call) => `${call.interval}:${call.opts?.limit}`);

const idOf = async (symbol: string): Promise<number> =>
  (await prisma.instrument.findUniqueOrThrow({ where: { symbol }, select: { id: true } })).id;

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

async function trade(symbol: string, type: 'buy' | 'sell', date: string, quantity: string) {
  await prisma.transaction.create({
    data: {
      instrumentId: await idOf(symbol),
      type,
      tradeDate: day(date),
      quantity,
      price: '100',
      fee: '0',
    },
  });
}

async function split(symbol: string, date: string, from: number, to: number) {
  await prisma.transaction.create({
    data: {
      instrumentId: await idOf(symbol),
      type: 'split',
      tradeDate: day(date),
      splitFrom: from,
      splitTo: to,
    },
  });
}

async function alertOn(symbol: string, status: 'active' | 'paused' | 'triggered' = 'active') {
  return prisma.alert.create({
    data: {
      instrumentId: await idOf(symbol),
      kind: 'price',
      direction: 'above',
      threshold: '500',
      status,
    },
  });
}

/** Lo que publica la API tras cambiar el portafolio o las alertas. */
async function publish(reason: TrackingEvent['reason']): Promise<void> {
  const event: TrackingEvent = { reason, at: new Date().toISOString() };
  await redis.publish(TEST_TRACKING_CHANNEL, JSON.stringify(event));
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

  const now = () => clock;
  provider = new SpyProvider(new MockMarketDataProvider({ now }), { maxCandles: 120 });
  const instruments = new PrismaInstrumentStore(prisma);
  const candleStore = new PrismaCandleStore(prisma);
  const quoteStore = new PrismaQuoteStore(prisma);
  const sink = new RedisQuoteSink(redis, quoteStore, now, TEST_CHANNELS.quotes);
  const logger = recordingLogger();
  const context = { logger, now, isStopping: () => false };
  const getDailyOnlySymbols = () => state.dailyOnly;
  const getHistoryOnlySymbols = () => state.historyOnly;

  restartedBackfill = () =>
    new BackfillHandler({
      ...context,
      provider,
      candles: candleStore,
      getDailyOnlySymbols,
      getHistoryOnlySymbols,
      retryGuard: new RedisHistoryRetryGuard(redis, logger),
      portfolio: { lastTransactionDates: () => portfolioStore.lastTransactionDates() },
    });
  backfill = restartedBackfill();
  quotesPoll = new QuotesPollHandler({
    ...context,
    provider,
    instruments,
    quotes: quoteStore,
    sink,
    getStaleAfterSeconds: () => state.quoteIntervalSeconds,
  });
  intraday = new IntradaySyncHandler({ ...context, provider, instruments, candles: candleStore });
  dailySync = new DailySyncHandler({
    ...context,
    provider,
    instruments,
    candles: candleStore,
    sink,
    getDailyOnlySymbols,
    marker: new RedisDailySyncMarker(redis, logger),
    dataKind: 'mock',
    retryGuard: new RedisHistoryRetryGuard(redis, logger),
  });

  queue = new FakeQueue();
  portfolioStore = new PrismaPortfolioStore(prisma, openQuantities, logger);
  service = new TrackingService(
    config,
    state,
    new PrismaFavoriteStore(prisma),
    portfolioStore,
    new PrismaAlertStore(prisma),
    instruments,
    queue,
    redis,
  );
  service.logger = recordingLogger();
  catalogSync = new CatalogSyncHandler({
    ...context,
    provider,
    instruments,
    getTrackedSymbols: () => state.symbols,
    enqueue: (name, data) => queue.add(name, data),
    recalculateTracking: () => service.recalculate('catalog-sync'),
    catalogKind: new SettingsCatalogKindStore(new PrismaSettingsStore(prisma), logger),
    dataKind: 'mock',
  });

  await instruments.upsertCatalog(await provider.listInstruments(), new Set(['AAPL']));
  await service.recalculate('arranque', { enqueue: false, reschedule: false });

  watcher = new TrackingWatcher({
    channels: [
      favoritesChannel(
        new RedisChannelSubscription(
          TEST_REDIS_URL,
          TEST_FAVORITES_CHANNEL,
          'worker-favorites-test-2',
        ),
      ),
      trackingChannel(
        new RedisChannelSubscription(
          TEST_REDIS_URL,
          TEST_TRACKING_CHANNEL,
          'worker-tracking-test-2',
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
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE notifications, alerts, transactions, favorites CASCADE',
  );
  await prisma.$executeRawUnsafe('TRUNCATE TABLE candles_1d, candles_1m, quotes_latest');
  const failures = await redis.keys('backfill:history-failures:*');
  if (failures.length > 0) await redis.del(...failures);
  await prisma.$executeRawUnsafe(
    "UPDATE instruments SET is_active = true, currency = CASE symbol WHEN 'KO' THEN 'USD' WHEN 'DIS' THEN 'USD' ELSE currency END",
  );
  await service.recalculate('prueba', { enqueue: false, reschedule: false });
  clock = IN_SESSION;
  queue.added.length = 0;
  provider.calls.getQuotes.length = 0;
  provider.calls.getCandles.length = 0;
  provider.candleErrors.clear();
  provider.emptyCandles.clear();
});

describe('posiciones abiertas (BD y Redis reales)', () => {
  it('una compra abre una posición: el aviso portfolio la sigue, y se encola su backfill y su cotización', async () => {
    expect(await isTracked('MSFT')).toBe(false);

    await trade('MSFT', 'buy', '2026-11-02', '10');
    await publish('portfolio');

    await waitFor('MSFT seguido', async () => (await isTracked('MSFT')) || undefined);
    expect(state.positions).toEqual(['MSFT']);
    expect(state.symbols).toContain('MSFT');
    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
  });

  it('vender todo cierra la posición y deja de seguirse; las velas se conservan', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await publish('portfolio');
    await waitFor('MSFT seguido', async () => (await isTracked('MSFT')) || undefined);
    await backfill.run();
    const stored = await candleCount('candles_1d', 'MSFT');
    expect(stored).toBeGreaterThan(0);

    await trade('MSFT', 'sell', '2026-11-20', '10');
    await publish('portfolio');

    await waitFor('MSFT sin seguir', async () => !(await isTracked('MSFT')) || undefined);
    expect(state.positions).toEqual([]);
    expect(await candleCount('candles_1d', 'MSFT')).toBe(stored);
  });

  it('un split cuenta: comprar 10, split de 1 a 4 y vender 40 cierra la posición; vender 30 la deja abierta', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await split('MSFT', '2026-11-10', 1, 4);
    await trade('MSFT', 'sell', '2026-11-20', '30');
    await service.recalculate('prueba');
    expect(state.positions).toEqual(['MSFT']);

    await trade('MSFT', 'sell', '2026-11-21', '10');
    await service.recalculate('prueba');

    expect(state.positions).toEqual([]);
    expect(await isTracked('MSFT')).toBe(false);
  });

  it('un instrumento dado de baja en el catálogo no se sigue aunque tenga posición', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await prisma.$executeRawUnsafe(
      "UPDATE instruments SET is_active = false WHERE symbol = 'MSFT'",
    );

    await service.recalculate('prueba');

    expect(state.positions).toEqual([]);
    expect(await isTracked('MSFT')).toBe(false);
  });
});

describe('instrumentos con alerta activa', () => {
  it('una alerta activa se sigue; pausada o disparada deja de seguirse', async () => {
    const alert = await alertOn('NVDA');
    await publish('alerts');
    await waitFor('NVDA seguido', async () => (await isTracked('NVDA')) || undefined);
    expect(state.alerts).toEqual(['NVDA']);

    await prisma.alert.update({ where: { id: alert.id }, data: { status: 'paused' } });
    await publish('alerts');
    await waitFor('NVDA sin seguir', async () => !(await isTracked('NVDA')) || undefined);

    await prisma.alert.update({ where: { id: alert.id }, data: { status: 'triggered' } });
    await service.recalculate('prueba');
    expect(state.alerts).toEqual([]);
  });

  it('varias alertas del mismo instrumento no lo duplican, y borrar la alerta lo deja de seguir', async () => {
    const first = await alertOn('NVDA');
    await prisma.alert.create({
      data: {
        instrumentId: await idOf('NVDA'),
        kind: 'price',
        direction: 'below',
        threshold: '100',
      },
    });
    await service.recalculate('prueba');
    expect(state.alerts).toEqual(['NVDA']);

    await prisma.alert.deleteMany({});
    await service.recalculate('prueba');
    expect(state.alerts).toEqual([]);
    expect(first.id).toBeGreaterThan(0);
  });

  it('un instrumento dado de baja con alerta activa no se sigue', async () => {
    await alertOn('NVDA');
    await prisma.$executeRawUnsafe(
      "UPDATE instruments SET is_active = false WHERE symbol = 'NVDA'",
    );

    await service.recalculate('prueba');

    expect(state.alerts).toEqual([]);
    expect(await isTracked('NVDA')).toBe(false);
  });
});

describe('avisos por Redis', () => {
  it('los avisos de favoritos y de seguimiento comparten el agrupador: un solo recálculo', async () => {
    const recalculate = vi.spyOn(service, 'recalculate');
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await alertOn('NVDA');

    await publish('portfolio');
    await publish('alerts');
    await redis.publish(
      TEST_FAVORITES_CHANNEL,
      JSON.stringify({ action: 'added', symbol: 'KO', at: new Date().toISOString() }),
    );
    await waitFor('MSFT y NVDA seguidos', async () =>
      (await isTracked('MSFT')) && (await isTracked('NVDA')) ? true : undefined,
    );
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate.mock.calls[0]?.[0]).toContain('operaciones del portafolio');
    expect(recalculate.mock.calls[0]?.[0]).toContain('alertas');
    recalculate.mockRestore();
  });

  it('un mensaje inválido en el canal tracking se ignora', async () => {
    const recalculate = vi.spyOn(service, 'recalculate');

    await redis.publish(TEST_TRACKING_CHANNEL, 'no es json');
    await redis.publish(TEST_TRACKING_CHANNEL, JSON.stringify({ reason: 'otra', at: 'hoy' }));
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(recalculate).not.toHaveBeenCalled();
    recalculate.mockRestore();
  });
});

describe('pares de divisas solo con vela diaria', () => {
  it('con operaciones en USD hace falta USD/MXN: no es is_tracked, el backfill carga solo 1d y nunca se sondea', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await publish('portfolio');
    await waitFor('USD/MXN pedido', async () => (state.dailyOnly.length > 0 ? true : undefined));

    expect(state.dailyOnly).toEqual(['USD/MXN']);
    expect(state.symbols).not.toContain('USD/MXN');
    expect(await isTracked('USD/MXN')).toBe(false);
    // Un par nuevo encola el backfill al momento (y MSFT, además, su cotización).
    expect(queue.addedNames).toContain('backfill');

    await backfill.run();
    await quotesPoll.run({});
    await intraday.run();

    const pair = provider.calls.getCandles.filter((call) => call.symbol === 'USD/MXN');
    expect(pair.map((call) => [call.interval, call.opts?.limit])).toEqual([['1d', 5000]]);
    expect(provider.calls.getQuotes.flat()).not.toContain('USD/MXN');
    expect(await candleCount('candles_1d', 'USD/MXN')).toBeGreaterThan(0);
    expect(await candleCount('candles_1m', 'USD/MXN')).toBe(0);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM quotes_latest q JOIN instruments i ON i.id = q.instrument_id WHERE i.symbol = 'USD/MXN'`,
      ),
    ).toBe(0);
  });

  it('daily-sync (markets) sí sincroniza la vela diaria del par, sin cotizaciones ni minutos', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await service.recalculate('prueba');
    await backfill.run();
    provider.calls.getCandles.length = 0;

    await dailySync.run({ scope: 'markets' });

    expect(provider.calls.getCandles).toContainEqual({
      symbol: 'USD/MXN',
      interval: '1d',
      opts: { limit: 10 },
    });
    expect(provider.calls.getCandles.filter((call) => call.interval === '1m')).toEqual([]);
    expect(provider.calls.getQuotes).toEqual([]);
  });

  it('operaciones en EUR y GBX añaden EUR/USD y GBP/USD, y borrarlas quita los pares', async () => {
    await prisma.$executeRawUnsafe("UPDATE instruments SET currency = 'EUR' WHERE symbol = 'KO'");
    await prisma.$executeRawUnsafe("UPDATE instruments SET currency = 'GBX' WHERE symbol = 'DIS'");
    await trade('KO', 'buy', '2026-11-02', '5');
    await trade('DIS', 'buy', '2026-11-02', '5');

    await service.recalculate('prueba');
    expect(state.dailyOnly).toEqual(['EUR/USD', 'GBP/USD', 'USD/MXN']);
    expect(queue.addedNames).toContain('backfill');
    for (const pair of state.dailyOnly) expect(await isTracked(pair)).toBe(false);

    await prisma.transaction.deleteMany({});
    await service.recalculate('prueba');
    expect(state.dailyOnly).toEqual([]);
  });

  it('una posición cerrada sigue necesitando los pares (la conversión usa las fechas de las operaciones)', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await trade('MSFT', 'sell', '2026-11-20', '10');

    await service.recalculate('prueba');

    expect(state.positions).toEqual([]);
    expect(state.dailyOnly).toEqual(['USD/MXN']);
  });

  it('un par que ya se sigue del todo (favorito) no es solo diario', async () => {
    await prisma.$executeRawUnsafe(
      "INSERT INTO favorites (instrument_id, position) SELECT id, 0 FROM instruments WHERE symbol = 'USD/MXN'",
    );
    await trade('MSFT', 'buy', '2026-11-02', '10');

    await service.recalculate('prueba');

    expect(state.dailyOnly).toEqual([]);
    expect(await isTracked('USD/MXN')).toBe(true);
  });
});

describe('histórico de operaciones pasadas (BD y Redis reales)', () => {
  const failureKey = 'backfill:history-failures:MSFT';

  /** MSFT: compra en noviembre y venta completa después; no se sigue y no tiene ninguna vela. */
  async function closePosition(): Promise<void> {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await trade('MSFT', 'sell', '2026-11-20', '10');
  }

  it('listTransactionSymbols devuelve los instrumentos activos con operaciones, abiertos o no', async () => {
    await closePosition();
    await trade('KO', 'buy', '2026-11-02', '5');
    await trade('DIS', 'buy', '2026-11-02', '5');
    await prisma.$executeRawUnsafe("UPDATE instruments SET is_active = false WHERE symbol = 'DIS'");

    expect((await portfolioStore.listTransactionSymbols()).sort()).toEqual(['KO', 'MSFT']);
  });

  it('una posición cerrada sin velas se carga una sola vez, solo con 1d: sin cotizaciones, intradía ni daily-sync', async () => {
    await closePosition();
    await publish('portfolio');
    await waitFor('MSFT solo histórico', async () =>
      state.historyOnly.length > 0 ? true : undefined,
    );

    expect(state.historyOnly).toEqual(['MSFT']);
    expect(state.positions).toEqual([]);
    expect(state.symbols).not.toContain('MSFT');
    expect(await isTracked('MSFT')).toBe(false);
    // Se encola al momento: el backfill del histórico (y el del par USD/MXN) en un solo job; ni cotizaciones
    // ni daily-sync de irlandeses.
    expect(queue.addedNames).toEqual(['backfill']);

    await backfill.run();

    expect(callsFor('MSFT')).toEqual(['1d:5000']);
    expect(await candleCount('candles_1d', 'MSFT')).toBeGreaterThan(0);
    expect(await candleCount('candles_1m', 'MSFT')).toBe(0);

    // Ni los sondeos ni las sincronizaciones periódicas lo vuelven a pedir.
    provider.calls.getCandles.length = 0;
    await backfill.run();
    await quotesPoll.run({});
    await intraday.run();
    await dailySync.run({ scope: 'markets' });
    expect(callsFor('MSFT')).toEqual([]);
    expect(provider.calls.getQuotes.flat()).not.toContain('MSFT');
    expect(
      await count(
        `SELECT count(*)::int AS n FROM quotes_latest q JOIN instruments i ON i.id = q.instrument_id WHERE i.symbol = 'MSFT'`,
      ),
    ).toBe(0);
    expect(await isTracked('MSFT')).toBe(false);
  });

  it('no se vuelve a encolar en los recálculos siguientes', async () => {
    await closePosition();
    await service.recalculate('operaciones del portafolio');
    expect(queue.addedNames).toEqual(['backfill']);

    await service.recalculate('periódico');
    await service.recalculate('reconexión');

    expect(queue.addedNames).toEqual(['backfill']);
  });

  it('una posición cerrada que ya tenía velas (se siguió antes) no gasta ningún crédito', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await publish('portfolio');
    await waitFor('MSFT seguido', async () => (await isTracked('MSFT')) || undefined);
    await backfill.run();
    const stored = await candleCount('candles_1d', 'MSFT');

    await trade('MSFT', 'sell', '2026-11-20', '10');
    await publish('portfolio');
    await waitFor('MSFT solo histórico', async () =>
      state.historyOnly.length > 0 ? true : undefined,
    );
    provider.calls.getCandles.length = 0;
    await backfill.run();

    expect(state.historyOnly).toEqual(['MSFT']);
    expect(callsFor('MSFT')).toEqual([]);
    expect(await candleCount('candles_1d', 'MSFT')).toBe(stored);
  });

  it('una posición abierta que no cambia sigue como siempre y no se encola de nuevo', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await service.recalculate('operaciones del portafolio');
    expect(state.positions).toEqual(['MSFT']);
    expect(state.historyOnly).toEqual([]);
    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
    queue.added.length = 0;

    await service.recalculate('periódico');
    await service.recalculate('periódico');

    expect(state.historyOnly).toEqual([]);
    expect(queue.added).toEqual([]);
    expect(await isTracked('MSFT')).toBe(true);
  });

  it('si el proveedor falla, no insiste: tras 3 intentos para, también tras un reinicio, hasta que caduca la marca', async () => {
    await closePosition();
    await service.recalculate('operaciones del portafolio');
    provider.candleErrors.set('MSFT', new MarketDataError('network', 'fallo simulado'));

    // Los tres intentos del propio job (BullMQ los reintenta con backoff).
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(backfill.run()).rejects.toThrow(/network/);
    }
    expect(callsFor('MSFT')).toEqual(['1d:5000', '1d:5000', '1d:5000']);
    expect(await redis.get(failureKey)).toBe('3');
    const ttl = await redis.ttl(failureKey);
    expect(ttl).toBeGreaterThan(86_300);
    expect(ttl).toBeLessThanOrEqual(86_400);

    // Otro backfill (un símbolo nuevo, el arranque, catalog-sync...), incluso en un proceso nuevo: nada.
    const summary = await backfill.run();
    const afterRestart = await restartedBackfill().run();
    await service.recalculate('periódico');
    await service.recalculate('periódico');
    expect(callsFor('MSFT')).toHaveLength(3);
    expect(summary.detail).toBe('1 en espera tras fallos recientes');
    expect(afterRestart.detail).toBe('1 en espera tras fallos recientes');
    expect(queue.addedNames).toEqual(['backfill']);

    // Pasadas las 24 h la marca caduca y vuelve a intentarlo (ahora el proveedor responde).
    await redis.del(failureKey);
    provider.candleErrors.clear();
    await backfill.run();
    expect(callsFor('MSFT')).toHaveLength(4);
    expect(await candleCount('candles_1d', 'MSFT')).toBeGreaterThan(0);
  });

  it('un fallo definitivo (not_found) o un proveedor sin velas se intenta una sola vez', async () => {
    await closePosition();
    await trade('KO', 'buy', '2026-11-02', '5');
    await trade('KO', 'sell', '2026-11-20', '5');
    await service.recalculate('operaciones del portafolio');
    provider.candleErrors.set('MSFT', new MarketDataError('not_found', 'no existe'));
    provider.emptyCandles.add('KO');

    await backfill.run();
    await backfill.run();
    await restartedBackfill().run();

    expect(callsFor('MSFT')).toEqual(['1d:5000']);
    expect(callsFor('KO')).toEqual(['1d:5000']);
    expect(await redis.get(failureKey)).toBe('3');
    expect(await redis.get('backfill:history-failures:KO')).toBe('3');
  });

  it('budget_exhausted para el job pero no marca al símbolo: se reintenta en la siguiente ejecución', async () => {
    await closePosition();
    await service.recalculate('operaciones del portafolio');
    provider.candleErrors.set('MSFT', new MarketDataError('budget_exhausted', 'sin cupo'));

    await expect(backfill.run()).rejects.toThrow();
    expect(await redis.get(failureKey)).toBeNull();

    provider.candleErrors.clear();
    await backfill.run();
    expect(await candleCount('candles_1d', 'MSFT')).toBeGreaterThan(0);
  });
});

describe('catalog-sync recalcula el seguimiento (BD y Redis reales)', () => {
  it('un par que faltaba en el catálogo y entra con la sincronización se carga sin esperar al recálculo periódico', async () => {
    // VUSA.L cotiza en GBP (lo dice el catálogo y la sincronización no lo cambia): hace falta GBP/USD.
    await prisma.$executeRawUnsafe(
      "UPDATE instruments SET is_active = false WHERE symbol = 'GBP/USD'",
    );
    await trade('VUSA.L', 'buy', '2026-11-02', '5');
    await service.recalculate('prueba', { enqueue: false });
    expect(state.dailyOnly).not.toContain('GBP/USD');
    queue.added.length = 0;

    await catalogSync.run();

    expect(state.dailyOnly).toContain('GBP/USD');
    expect(await isTracked('GBP/USD')).toBe(false);
    expect(queue.addedNames).toContain('backfill');

    await backfill.run();
    expect(callsFor('GBP/USD')).toEqual(['1d:5000']);
  });

  it('tras la sincronización los símbolos seguidos que acaban de entrar en el catálogo quedan marcados', async () => {
    await prisma.$executeRawUnsafe(
      "UPDATE instruments SET is_active = false WHERE symbol = 'MSFT'",
    );
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await service.recalculate('prueba', { enqueue: false });
    expect(state.positions).toEqual([]); // inactivo: no se sigue

    await catalogSync.run();

    expect(state.positions).toEqual(['MSFT']);
    expect(await isTracked('MSFT')).toBe(true);
  });
});

describe('histórico diario atrasado (BD y Redis reales)', () => {
  const closes = (symbol: string) =>
    prisma.$queryRawUnsafe<Array<{ time: Date; close: number }>>(
      `SELECT c.time, c.close FROM candles_1d c JOIN instruments i ON i.id = c.instrument_id WHERE i.symbol = '${symbol}' ORDER BY c.time`,
    );
  /** Borra las velas diarias posteriores a `after` (el símbolo dejó de seguirse en esa fecha). */
  const dropDailyAfter = (symbol: string, after: string) =>
    prisma.$executeRawUnsafe(
      `DELETE FROM candles_1d WHERE time > TIMESTAMPTZ '${after} 00:00:00+00' AND instrument_id = (SELECT id FROM instruments WHERE symbol = '${symbol}')`,
    );
  const gapCalls = (symbol: string) =>
    provider.calls.getCandles
      .filter((call) => call.symbol === symbol && call.interval === '1d')
      .map((call) => call.opts?.limit);
  const failureKey = (symbol: string) => `backfill:history-failures:${symbol}`;

  /** MSFT seguido y cargado entero; después se pierden sus velas desde `after` (como tras semanas sin seguirlo). */
  async function trackedWithGap(after: string) {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await service.recalculate('operaciones del portafolio');
    await backfill.run();
    const complete = await closes('MSFT');
    await dropDailyAfter('MSFT', after);
    provider.calls.getCandles.length = 0;
    return complete;
  }

  it('al volver a seguir un símbolo con el histórico atrasado, pide lo que falta con una petición y no deja huecos', async () => {
    const complete = await trackedWithGap('2026-10-31');
    const stored = await closes('MSFT');
    const last = stored[stored.length - 1]?.time as Date;
    expect(stored.length).toBeLessThan(complete.length);
    const states = await new PrismaCandleStore(prisma).backfillState();
    expect(states.find((entry) => entry.symbol === 'MSFT')?.last1d).toEqual(last);

    const summary = await backfill.run();

    expect(gapCalls('MSFT')).toEqual([gapLimit(last, IN_SESSION)]);
    expect(summary.failures).toBe(0);
    expect((await closes('MSFT')).map((row) => row.time.getTime())).toEqual(
      complete.map((row) => row.time.getTime()),
    );
  });

  it('un histórico al día no pide nada', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await service.recalculate('operaciones del portafolio');
    await backfill.run();
    provider.calls.getCandles.length = 0;

    await backfill.run();

    expect(provider.calls.getCandles).toEqual([]);
  });

  it('si hubo un split durante el hueco, recarga el histórico completo y la escala queda coherente', async () => {
    const complete = await trackedWithGap('2026-10-31');
    // Lo guardado está en la escala antigua (todo valía 4 veces más).
    await prisma.$executeRawUnsafe(
      `UPDATE candles_1d SET open = open * 4, high = high * 4, low = low * 4, close = close * 4
       WHERE instrument_id = (SELECT id FROM instruments WHERE symbol = 'MSFT')`,
    );
    const stored = await closes('MSFT');
    const last = stored[stored.length - 1]?.time as Date;

    await backfill.run();

    expect(gapCalls('MSFT')).toEqual([gapLimit(last, IN_SESSION), 5000]);
    const after = await closes('MSFT');
    expect(after).toHaveLength(complete.length);
    // Todas las velas vuelven a la escala del proveedor (menos la provisional del día, que cambia con el reloj).
    for (const [index, row] of after.slice(0, -1).entries()) {
      expect(row.close).toBeCloseTo(complete[index]?.close ?? 0, 6);
    }
  });

  it('daily-sync también cubre el tramo si la ventana de 10 sesiones no toca lo guardado', async () => {
    const complete = await trackedWithGap('2026-10-31');
    const stored = await closes('MSFT');
    const last = stored[stored.length - 1]?.time as Date;

    await dailySync.run({ scope: 'markets' });

    expect(gapCalls('MSFT')).toEqual([10, gapLimit(last, IN_SESSION)]);
    expect((await closes('MSFT')).map((row) => row.time.getTime())).toEqual(
      complete.map((row) => row.time.getTime()),
    );
  });

  it('un par solo diario atrasado también se repara', async () => {
    await trade('MSFT', 'buy', '2026-11-02', '10');
    await service.recalculate('operaciones del portafolio');
    await backfill.run();
    const complete = await closes('USD/MXN');
    expect(complete.length).toBeGreaterThan(0);
    await dropDailyAfter('USD/MXN', '2026-10-31');
    provider.calls.getCandles.length = 0;

    await backfill.run();

    expect(gapCalls('USD/MXN')).toHaveLength(1);
    expect(gapCalls('MSFT')).toEqual([]);
    expect((await closes('USD/MXN')).length).toBe(complete.length);
  });

  describe('posiciones cerradas', () => {
    /** MSFT: comprada y vendida en noviembre, con su histórico ya cargado; después pierde velas. */
    async function closedWithCandles(after: string) {
      await trade('MSFT', 'buy', '2026-11-02', '10');
      await trade('MSFT', 'sell', '2026-11-20', '10');
      await service.recalculate('operaciones del portafolio');
      await backfill.run();
      const complete = await closes('MSFT');
      await dropDailyAfter('MSFT', after);
      provider.calls.getCandles.length = 0;
      return complete;
    }

    it('PrismaPortfolioStore.lastTransactionDates da la fecha de la última operación de cada instrumento activo', async () => {
      await trade('MSFT', 'buy', '2026-11-02', '10');
      await trade('MSFT', 'sell', '2026-11-20', '10');
      await trade('KO', 'buy', '2026-10-05', '5');
      await trade('DIS', 'buy', '2026-10-06', '5');
      await prisma.$executeRawUnsafe(
        "UPDATE instruments SET is_active = false WHERE symbol = 'DIS'",
      );

      const dates = await portfolioStore.lastTransactionDates();

      expect(
        [...dates].map(([symbol, date]) => [symbol, date.toISOString().slice(0, 10)]).sort(),
      ).toEqual([
        ['KO', '2026-10-05'],
        ['MSFT', '2026-11-20'],
      ]);
    });

    it('si su última vela es anterior a su última operación completa el tramo que falta', async () => {
      const complete = await closedWithCandles('2026-10-15');
      const stored = await closes('MSFT');
      const last = stored[stored.length - 1]?.time as Date;

      await backfill.run();

      expect(gapCalls('MSFT')).toEqual([gapLimit(last, IN_SESSION)]);
      expect((await closes('MSFT')).length).toBe(complete.length);
    });

    it('si su última vela ya llega a su última operación no se refresca', async () => {
      await closedWithCandles('2026-11-17');

      await backfill.run();

      expect(gapCalls('MSFT')).toEqual([]);
    });

    it('si el proveedor falla, no insiste: 3 intentos y a esperar, también tras reiniciar', async () => {
      await closedWithCandles('2026-10-15');
      provider.candleErrors.set('MSFT', new MarketDataError('network', 'fallo simulado'));

      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(backfill.run()).rejects.toThrow(/network/);
      }
      const afterRestart = await restartedBackfill().run();

      expect(gapCalls('MSFT')).toHaveLength(3);
      expect(afterRestart.detail).toBe('1 en espera tras fallos recientes');
      expect(await redis.get(failureKey('MSFT'))).toBe('3');
    });

    it('si el proveedor no tiene velas posteriores, lo intenta una sola vez', async () => {
      await closedWithCandles('2026-10-15');
      provider.emptyCandles.add('MSFT');

      await backfill.run();
      await backfill.run();
      await restartedBackfill().run();

      expect(gapCalls('MSFT')).toHaveLength(1);
      expect(await redis.get(failureKey('MSFT'))).toBe('3');
    });
  });
});

/**
 * Un símbolo nuevo (favorito, posición o alerta) con la bolsa CERRADA recibe la cotización del último
 * cierre en segundos, no en el siguiente intervalo: el recálculo encola `backfill` y el sondeo puntual,
 * y `quotes-poll` lo incluye en la pasada final porque no tiene ninguna cotización guardada. Camino
 * completo con BD y Redis reales: aviso por Redis, watcher, recálculo, jobs encolados y handlers.
 */
describe('símbolo nuevo con el mercado cerrado (BD y Redis reales)', () => {
  const SATURDAY = new Date('2026-12-05T12:00:00Z'); // acciones y divisas cerradas
  const NIGHT_IN_LIMA = new Date('2026-12-01T03:00:00Z'); // martes 03:00 UTC = lunes 22:00 en Lima

  /** Lo que haría la cola con lo encolado: los jobs en orden. */
  async function runQueued(): Promise<void> {
    for (const job of [...queue.added]) {
      if (job.name === 'backfill') await backfill.run();
      if (job.name === 'quotes-poll') await quotesPoll.run(job.data ?? {});
    }
    queue.added.length = 0;
  }

  beforeEach(async () => {
    // Las cotizaciones de Redis de otros tests (quotes_latest sí se vacía en cada uno).
    const stale = await redis.keys('quote:*');
    if (stale.length > 0) await redis.del(...stale);
  });

  const quoteInRedis = async (symbol: string) => redis.get(`quote:${symbol}`);
  const quoteRows = (symbol: string) =>
    count(
      `SELECT count(*)::int AS n FROM quotes_latest q JOIN instruments i ON i.id = q.instrument_id WHERE i.symbol = '${symbol}'`,
    );

  it.each([
    [
      'un favorito',
      'KO',
      async () => {
        await prisma.$executeRawUnsafe(
          "INSERT INTO favorites (instrument_id, position) SELECT id, 0 FROM instruments WHERE symbol = 'KO'",
        );
        await redis.publish(
          TEST_FAVORITES_CHANNEL,
          JSON.stringify({ action: 'added', symbol: 'KO', at: new Date().toISOString() }),
        );
      },
    ],
    [
      'una posición abierta',
      'MSFT',
      async () => {
        await trade('MSFT', 'buy', '2026-11-02', '10');
        await publish('portfolio');
      },
    ],
    [
      'una alerta activa',
      'NVDA',
      async () => {
        await alertOn('NVDA');
        await publish('alerts');
      },
    ],
  ])(
    '%s sobre un símbolo nuevo, de madrugada: su cotización llega en segundos',
    async (_origin, symbol, add) => {
      clock = NIGHT_IN_LIMA;
      expect(await quoteInRedis(symbol)).toBeNull();
      const started = Date.now();

      await add();
      await waitFor(`${symbol} seguido`, async () => (await isTracked(symbol)) || undefined);
      await waitFor('jobs encolados', async () => (queue.added.length >= 2 ? true : undefined));
      await runQueued();

      expect(queue.added).toEqual([]);
      expect(await quoteInRedis(symbol)).not.toBeNull();
      expect(await quoteRows(symbol)).toBe(1);
      expect(Date.now() - started).toBeLessThan(5_000);
      // Una sola petición de cotización: la de este cierre.
      expect(provider.calls.getQuotes.flat().filter((item) => item === symbol)).toHaveLength(1);
    },
  );

  it('un par de divisas seguido en fin de semana sin ninguna cotización recibe la del último cierre', async () => {
    clock = SATURDAY;
    await prisma.$executeRawUnsafe(
      "INSERT INTO favorites (instrument_id, position) SELECT id, 0 FROM instruments WHERE symbol = 'GBP/USD'",
    );

    await redis.publish(
      TEST_FAVORITES_CHANNEL,
      JSON.stringify({ action: 'added', symbol: 'GBP/USD', at: new Date().toISOString() }),
    );
    await waitFor('jobs encolados', async () => (queue.added.length >= 2 ? true : undefined));
    await runQueued();

    expect(await quoteInRedis('GBP/USD')).not.toBeNull();
  });

  it('es UNA pasada por cierre: los sondeos siguientes no vuelven a pedir lo que no devolvió el proveedor', async () => {
    clock = NIGHT_IN_LIMA;
    provider.omittedQuotes.add('KO');
    await prisma.$executeRawUnsafe(
      "INSERT INTO favorites (instrument_id, position) SELECT id, 0 FROM instruments WHERE symbol = 'KO'",
    );
    await redis.publish(
      TEST_FAVORITES_CHANNEL,
      JSON.stringify({ action: 'added', symbol: 'KO', at: new Date().toISOString() }),
    );
    await waitFor('jobs encolados', async () => (queue.added.length >= 2 ? true : undefined));
    await runQueued();
    provider.calls.getQuotes.length = 0;

    await quotesPoll.run({});
    await quotesPoll.run({ staleOnly: true });

    expect(provider.calls.getQuotes.flat()).not.toContain('KO');
    provider.omittedQuotes.clear();
  });
});
