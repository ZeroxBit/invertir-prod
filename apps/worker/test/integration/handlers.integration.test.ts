import { IRISH_ETFS, MockMarketDataProvider } from '@invertir/market-data';
import type { Quote } from '@invertir/shared';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SettingsCatalogKindStore } from '../../src/data-kind/catalog-kind';
import { PrismaCandleStore } from '../../src/db/candle.store';
import { PrismaInstrumentStore } from '../../src/db/instrument.store';
import { PrismaPortfolioStore } from '../../src/db/portfolio.store';
import { PrismaQuoteStore } from '../../src/db/quote.store';
import { PrismaSettingsStore } from '../../src/db/settings.store';
import { HeartbeatService } from '../../src/heartbeat/heartbeat.service';
import { BackfillHandler } from '../../src/jobs/handlers/backfill.handler';
import { CatalogSyncHandler } from '../../src/jobs/handlers/catalog-sync.handler';
import { RedisDailySyncMarker } from '../../src/jobs/daily-sync-marker';
import { DailySyncHandler } from '../../src/jobs/handlers/daily-sync.handler';
import { IntradaySyncHandler } from '../../src/jobs/handlers/intraday-sync.handler';
import { QuotesPollHandler } from '../../src/jobs/handlers/quotes-poll.handler';
import { RedisHistoryRetryGuard } from '../../src/jobs/history-retry-guard';
import { RedisQuoteSink } from '../../src/jobs/quote-sink';
import { openQuantities } from '../../src/portfolio/open-quantities';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { recordingLogger } from '../helpers/fakes';
import { TEST_CHANNELS } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis } from './helpers';

/** Lunes 2026-11-30, 11:00 en Nueva York: la sesión regular de EE.UU. está abierta. */
const IN_SESSION = new Date('2026-11-30T16:00:00Z');
const TRACKED = ['AAPL', 'EUR/USD', 'BTC/USD', 'CSPX.L'];
const MINUTE_MS = 60_000;

let prisma: PrismaService;
let redis: Redis;
let now = IN_SESSION;
let enqueued: string[];

function build(tracked: string[] = TRACKED) {
  const clock = () => now;
  const provider = new MockMarketDataProvider({ now: clock });
  const instruments = new PrismaInstrumentStore(prisma);
  const candles = new PrismaCandleStore(prisma);
  const quotes = new PrismaQuoteStore(prisma);
  const sink = new RedisQuoteSink(redis, quotes, clock, TEST_CHANNELS.quotes);
  const context = { logger: recordingLogger(), now: clock, isStopping: () => false };
  return {
    provider,
    instruments,
    candles,
    quotes,
    catalogSync: new CatalogSyncHandler({
      ...context,
      provider,
      instruments,
      getTrackedSymbols: () => tracked,
      enqueue: async (name) => {
        enqueued.push(name);
      },
      recalculateTracking: async () => undefined,
      catalogKind: new SettingsCatalogKindStore(new PrismaSettingsStore(prisma), context.logger),
      dataKind: 'mock',
    }),
    backfill: new BackfillHandler({
      ...context,
      provider,
      candles,
      getDailyOnlySymbols: () => [],
      getHistoryOnlySymbols: () => [],
      retryGuard: new RedisHistoryRetryGuard(redis, context.logger),
      portfolio: new PrismaPortfolioStore(prisma, openQuantities, context.logger),
    }),
    quotesPoll: new QuotesPollHandler({
      ...context,
      provider,
      instruments,
      quotes,
      sink,
      getStaleAfterSeconds: () => 900,
    }),
    intradaySync: new IntradaySyncHandler({ ...context, provider, instruments, candles }),
    dailySync: new DailySyncHandler({
      ...context,
      provider,
      instruments,
      candles,
      sink,
      getDailyOnlySymbols: () => [],
      marker: new RedisDailySyncMarker(redis, context.logger),
      dataKind: 'mock',
      retryGuard: new RedisHistoryRetryGuard(redis, context.logger),
    }),
  };
}

async function count(table: string, where = ''): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM ${table} ${where}`,
  );
  return rows[0]?.n ?? 0;
}

async function countForSymbol(table: string, symbol: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM ${table} t JOIN instruments i ON i.id = t.instrument_id WHERE i.symbol = $1`,
    symbol,
  );
  return rows[0]?.n ?? 0;
}

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
});

afterAll(async () => {
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await resetRedis(redis);
  now = IN_SESSION;
  enqueued = [];
});

describe('catalog-sync (BD real)', () => {
  it('vuelca el catálogo del mock, marca los seguidos y rellena provider_symbol de los irlandeses', async () => {
    const { catalogSync, provider } = build();
    const catalogSize = (await provider.listInstruments()).length;

    const summary = await catalogSync.run();

    expect(summary.symbols).toBe(catalogSize);
    expect(await count('instruments')).toBe(catalogSize);
    expect(await count('instruments', 'WHERE is_tracked')).toBe(TRACKED.length);
    expect(await count('instruments', "WHERE is_tracked AND symbol = 'AAPL'")).toBe(1);
    expect(await count('instruments', 'WHERE NOT is_active')).toBe(0);
    const [cspx] = await prisma.$queryRaw<
      Array<{ provider_symbol: string; isin: string; type: string }>
    >`SELECT provider_symbol, isin, type::text FROM instruments WHERE symbol = 'CSPX.L'`;
    expect(cspx).toEqual({ provider_symbol: 'CSPX.LON', isin: 'IE00B5BMR087', type: 'etf' });
    expect(enqueued).toEqual(['backfill']);
  });

  it('al terminar bien anota en app_settings el tipo de datos del catálogo; si falla, no', async () => {
    const setting = () =>
      prisma.appSetting.findUnique({ where: { key: 'catalog_data_kind' } }).then((r) => r?.value);
    const { catalogSync, provider } = build();
    provider.listInstruments = async () => {
      throw new Error('proveedor caído');
    };

    await expect(catalogSync.run()).rejects.toThrow('proveedor caído');
    expect(await setting()).toBeUndefined();

    await build().catalogSync.run();
    expect(await setting()).toBe('mock');
    // Es un registro propio: no pisa el tipo de datos de velas y cotizaciones (market_data_kind).
    expect(await prisma.appSetting.findUnique({ where: { key: 'market_data_kind' } })).toBeNull();
  });

  it('es idempotente: una segunda ejecución no duplica filas y refresca updated_at', async () => {
    const { catalogSync, instruments } = build();
    await catalogSync.run();
    const first = await instruments.lastUpdatedAt();
    await new Promise((resolve) => setTimeout(resolve, 20));

    await catalogSync.run();

    expect(await count('instruments')).toBe((await build().provider.listInstruments()).length);
    expect((await instruments.lastUpdatedAt())!.getTime()).toBeGreaterThan(first!.getTime());
  });

  it('desactiva (sin borrar) lo que ya no viene y reactiva lo que vuelve', async () => {
    const { catalogSync } = build();
    await catalogSync.run();
    await prisma.$executeRaw`INSERT INTO instruments (symbol, name, exchange, type, currency) VALUES ('OLDX', 'Antiguo', 'NYSE', 'stock', 'USD')`;
    await prisma.$executeRaw`UPDATE instruments SET is_active = false WHERE symbol = 'MSFT'`;

    await catalogSync.run();

    expect(await count('instruments', "WHERE symbol = 'OLDX' AND NOT is_active")).toBe(1);
    expect(await count('instruments', "WHERE symbol = 'MSFT' AND is_active")).toBe(1);
  });

  it('PROTECCIÓN del 50 %: con un catálogo parcial no desactiva ningún instrumento', async () => {
    const { catalogSync, provider } = build();
    const catalogSize = (await provider.listInstruments()).length;
    await prisma.$executeRawUnsafe(
      `INSERT INTO instruments (symbol, name, exchange, type, currency)
       SELECT 'BULK' || g, 'Bulk ' || g, 'NYSE', 'stock', 'USD' FROM generate_series(1, ${catalogSize * 3}) g`,
    );

    await catalogSync.run();

    expect(await count('instruments', 'WHERE NOT is_active')).toBe(0);
    expect(await count('instruments')).toBe(catalogSize * 4);
  });

  it('upsert masivo: más de 1000 instrumentos en varios lotes', async () => {
    const { instruments } = build();
    const many = Array.from({ length: 2300 }, (_, i) => ({
      symbol: `T${i}`,
      name: `Título ${i}`,
      exchange: 'NYSE',
      type: 'stock' as const,
      currency: 'USD',
    }));

    expect(await instruments.upsertCatalog(many, new Set(['T0']))).toBe(2300);
    expect(await instruments.upsertCatalog(many, new Set(['T0']))).toBe(2300);

    expect(await count('instruments')).toBe(2300);
    expect(await count('instruments', 'WHERE is_tracked')).toBe(1);
  });
});

describe('backfill (BD real)', () => {
  it('carga velas 1d y 1m de los seguidos con intradía y solo 1d de los irlandeses', async () => {
    const { catalogSync, backfill } = build(['AAPL', 'BTC/USD', 'CSPX.L']);
    await catalogSync.run();

    const summary = await backfill.run();

    expect(summary).toMatchObject({ symbols: 3, failures: 0 });
    expect(await countForSymbol('candles_1d', 'AAPL')).toBeGreaterThan(1000);
    expect(await countForSymbol('candles_1m', 'AAPL')).toBe(5000);
    expect(await countForSymbol('candles_1m', 'BTC/USD')).toBe(5000);
    expect(await countForSymbol('candles_1d', 'CSPX.L')).toBeGreaterThan(1000);
    expect(await countForSymbol('candles_1m', 'CSPX.L')).toBe(0);
    expect(await countForSymbol('candles_1d', 'MSFT')).toBe(0); // no seguido

    // Las velas diarias llevan las 00:00 UTC de la sesión.
    const offHours = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM candles_1d WHERE (extract(epoch FROM time))::bigint % 86400 <> 0`;
    expect(offHours[0]?.n).toBe(0);
  });

  it('una segunda ejecución no hace nada (ya hay velas)', async () => {
    const { catalogSync, backfill } = build(['EUR/USD']);
    await catalogSync.run();
    await backfill.run();
    const before = await count('candles_1m');

    const second = await backfill.run();

    expect(second.symbols).toBe(0);
    expect(await count('candles_1m')).toBe(before);
  });
});

describe('quotes-poll (BD y Redis reales)', () => {
  it('en sesión escribe quotes_latest y Redis (SET con TTL) de los no irlandeses y publica por pub/sub', async () => {
    const { catalogSync, quotesPoll } = build();
    await catalogSync.run();

    const subscriber = createRedis();
    const received: Quote[] = [];
    subscriber.on('message', (channel, message) => {
      if (channel === TEST_CHANNELS.quotes) received.push(JSON.parse(message) as Quote);
    });
    await subscriber.subscribe(TEST_CHANNELS.quotes);

    try {
      const summary = await quotesPoll.run();
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(summary).toMatchObject({ symbols: 3, rows: 3 });

      // quotes_latest: solo los no irlandeses
      const rows = await prisma.$queryRaw<Array<{ symbol: string; price: number }>>`
        SELECT i.symbol, q.price FROM quotes_latest q JOIN instruments i ON i.id = q.instrument_id ORDER BY i.symbol`;
      expect(rows.map((r) => r.symbol)).toEqual(['AAPL', 'BTC/USD', 'EUR/USD']);

      // Redis: clave quote:<símbolo> con el JSON de Quote y vida de 2 días
      const stored = JSON.parse((await redis.get('quote:AAPL')) as string) as Quote;
      expect(stored.symbol).toBe('AAPL');
      expect(stored.price).toBe(rows.find((r) => r.symbol === 'AAPL')?.price);
      expect(await redis.ttl('quote:AAPL')).toBeGreaterThan(172_700);
      expect(await redis.ttl('quote:AAPL')).toBeLessThanOrEqual(172_800);
      expect(await redis.keys('quote:*')).toHaveLength(3);
      expect(await redis.exists('quote:CSPX.L')).toBe(0);

      // pub/sub: un mensaje por cotización, con el mismo JSON
      expect(received.map((q) => q.symbol).sort()).toEqual(['AAPL', 'BTC/USD', 'EUR/USD']);
      expect(received.find((q) => q.symbol === 'AAPL')).toEqual(stored);
    } finally {
      subscriber.disconnect();
    }
  });

  it('un segundo sondeo actualiza la misma fila (upsert) y no la duplica', async () => {
    const { catalogSync, quotesPoll } = build();
    await catalogSync.run();
    await quotesPoll.run();
    now = new Date(IN_SESSION.getTime() + 30 * MINUTE_MS);

    await quotesPoll.run();

    expect(await count('quotes_latest')).toBe(3);
  });

  it('staleOnly (sondeo del arranque): solo pide los símbolos sin cotización o con una vieja', async () => {
    const { catalogSync, quotesPoll } = build();
    await catalogSync.run();

    // Sin ninguna cotización guardada, pide los tres símbolos con el mercado abierto.
    expect(await quotesPoll.run({ staleOnly: true })).toMatchObject({ symbols: 3, rows: 3 });

    // El reloj fijo es 16:00 UTC: AAPL escrita hace 1 min (al día), EUR/USD hace 20 min (vieja).
    await prisma.$executeRaw`UPDATE quotes_latest q SET updated_at = '2026-11-30T15:59:00Z'
      FROM instruments i WHERE i.id = q.instrument_id AND i.symbol IN ('AAPL', 'BTC/USD')`;
    await prisma.$executeRaw`UPDATE quotes_latest q SET updated_at = '2026-11-30T15:40:00Z'
      FROM instruments i WHERE i.id = q.instrument_id AND i.symbol = 'EUR/USD'`;
    await redis.flushdb();

    const summary = await quotesPoll.run({ staleOnly: true });

    expect(summary).toMatchObject({ symbols: 1, rows: 1 });
    expect(await redis.keys('quote:*')).toEqual(['quote:EUR/USD']);

    // Con todo al día no escribe nada.
    await prisma.$executeRaw`UPDATE quotes_latest SET updated_at = '2026-11-30T15:59:30Z'`;
    await redis.flushdb();
    expect(await quotesPoll.run({ staleOnly: true })).toMatchObject({ symbols: 0 });
    expect(await redis.keys('quote:*')).toEqual([]);
  });

  it('con los mercados cerrados solo pide la última cotización de lo que no tiene ninguna, una vez', async () => {
    const { catalogSync, quotesPoll } = build(['AAPL', 'EUR/USD']);
    await catalogSync.run();
    now = new Date('2026-11-28T16:00:00Z'); // sábado

    // Sin ninguna cotización guardada: pasada final para los dos (1 crédito cada uno).
    const first = await quotesPoll.run();
    expect(first).toMatchObject({ symbols: 2, rows: 2 });
    expect(await count('quotes_latest')).toBe(2);

    // Con la cotización del último cierre ya guardada no vuelve a pedir nada.
    await redis.flushdb();
    const second = await quotesPoll.run();
    expect(second.symbols).toBe(0);
    expect(await redis.keys('quote:*')).toEqual([]);
  });
});

describe('quotes-poll: pasada final tras el cierre (BD y Redis reales)', () => {
  const CLOSE = new Date('2026-11-30T21:00:00Z');

  const updatedAtOf = async (symbol: string): Promise<Date> => {
    const rows = await prisma.$queryRaw<Array<{ updated_at: Date }>>`
      SELECT q.updated_at FROM quotes_latest q JOIN instruments i ON i.id = q.instrument_id
      WHERE i.symbol = ${symbol}`;
    return (rows[0] as { updated_at: Date }).updated_at;
  };

  /** `updated_at` lo escribe el reloj de la BD: para simular otra hora se retrasa a mano. */
  const pretendWrittenAt = async (symbol: string, at: Date): Promise<void> => {
    await prisma.$executeRaw`
      UPDATE quotes_latest SET updated_at = ${at}
      WHERE instrument_id = (SELECT id FROM instruments WHERE symbol = ${symbol})`;
  };

  it('guarda la cotización de después del cierre UNA vez, también tras reiniciar el worker', async () => {
    const { catalogSync, quotesPoll } = build(['AAPL']);
    await catalogSync.run();
    // Último sondeo de la sesión (cierra a las 21:00 UTC) y la pasada final justo después.
    now = new Date('2026-11-30T20:59:50Z');
    await quotesPoll.run();
    await pretendWrittenAt('AAPL', now);
    await redis.del('quote:AAPL');

    now = new Date('2026-11-30T21:00:10Z');
    const finalPass = await quotesPoll.run();

    expect(finalPass).toMatchObject({
      symbols: 1,
      rows: 1,
      detail: 'pasada final tras el cierre de 1 símbolo(s)',
    });
    expect((await updatedAtOf('AAPL')).getTime()).toBeGreaterThanOrEqual(CLOSE.getTime());
    const stored = JSON.parse((await redis.get('quote:AAPL')) as string) as Quote;
    expect(stored.symbol).toBe('AAPL');

    // Un sondeo más tarde y otro de un worker nuevo (sin memoria) no repiten la pasada.
    now = new Date('2026-11-30T21:15:00Z');
    const later = await quotesPoll.run();
    const restarted = await build(['AAPL']).quotesPoll.run();

    expect(later.symbols).toBe(0);
    expect(restarted.symbols).toBe(0);
  });

  it('un worker nuevo completa el cierre si la última cotización guardada es anterior', async () => {
    const { catalogSync, quotesPoll } = build(['AAPL']);
    await catalogSync.run();
    now = new Date('2026-11-30T20:59:50Z');
    await quotesPoll.run();
    await pretendWrittenAt('AAPL', now);

    now = new Date('2026-11-30T23:00:00Z');
    const summary = await build(['AAPL']).quotesPoll.run();

    expect(summary).toMatchObject({ symbols: 1, rows: 1 });
  });

  it('no hay pasada final si la última cotización guardada ya es posterior al cierre', async () => {
    const { catalogSync, quotesPoll } = build(['AAPL']);
    await catalogSync.run();
    now = new Date('2026-11-30T20:59:50Z');
    await quotesPoll.run();
    await pretendWrittenAt('AAPL', new Date('2026-11-30T21:00:05Z'));
    await redis.del('quote:AAPL');

    now = new Date('2026-11-30T23:00:00Z');
    const summary = await quotesPoll.run();

    expect(summary.symbols).toBe(0);
    expect(await redis.exists('quote:AAPL')).toBe(0);
  });
});

describe('intraday-sync (BD real)', () => {
  it('añade las velas de 1 minuto nuevas desde la última guardada, sin duplicar', async () => {
    const { catalogSync, backfill, intradaySync } = build(['BTC/USD']);
    await catalogSync.run();
    await backfill.run();
    const [before] = await prisma.$queryRaw<Array<{ n: number; last: Date }>>`
      SELECT count(*)::int AS n, max(time) AS last FROM candles_1m`;
    expect(before?.last.toISOString()).toBe('2026-11-30T16:00:00.000Z');

    now = new Date(IN_SESSION.getTime() + 10 * MINUTE_MS);
    const summary = await intradaySync.run();

    const [after] = await prisma.$queryRaw<Array<{ n: number; last: Date }>>`
      SELECT count(*)::int AS n, max(time) AS last FROM candles_1m`;
    expect(summary).toMatchObject({ symbols: 1, failures: 0 });
    expect(after?.last.toISOString()).toBe('2026-11-30T16:10:00.000Z');
    // 10 velas nuevas (16:01 a 16:10); la de las 16:00 se sobrescribe, no se duplica
    expect(after!.n - before!.n).toBe(10);
  });

  it('con cripto sincroniza aunque el mercado de EE.UU. esté cerrado', async () => {
    now = new Date('2026-11-28T16:00:00Z'); // sábado
    const { catalogSync, backfill, intradaySync } = build(['AAPL', 'BTC/USD']);
    await catalogSync.run();
    await backfill.run();
    now = new Date(now.getTime() + 5 * MINUTE_MS);

    const summary = await intradaySync.run();

    expect(summary.symbols).toBe(1);
    expect(await countForSymbol('candles_1m', 'BTC/USD')).toBeGreaterThan(5000);
  });
});

describe('daily-sync (BD y Redis reales)', () => {
  it('irish: cotización a Redis y quotes_latest, y velas 1d de los ETF irlandeses', async () => {
    const symbols = IRISH_ETFS.map((entry) => entry.instrument.symbol);
    const { catalogSync, dailySync } = build(symbols);
    await catalogSync.run();

    const summary = await dailySync.run({ scope: 'irish' });

    expect(summary).toMatchObject({ symbols: symbols.length, failures: 0 });
    expect(await count('quotes_latest')).toBe(symbols.length);
    expect(await redis.keys('quote:*')).toHaveLength(symbols.length);
    for (const symbol of symbols) {
      expect(await countForSymbol('candles_1d', symbol)).toBeGreaterThan(0);
    }
  });

  it('markets: velas 1d recientes de los seguidos que no son irlandeses', async () => {
    const { catalogSync, dailySync } = build(['AAPL', 'CSPX.L']);
    await catalogSync.run();

    await dailySync.run({ scope: 'markets' });

    expect(await countForSymbol('candles_1d', 'AAPL')).toBe(10);
    expect(await countForSymbol('candles_1d', 'CSPX.L')).toBe(0);
    expect(await count('quotes_latest')).toBe(0);
  });
});

describe('daily-sync: recarga por split (BD real)', () => {
  async function seededCloses(): Promise<Map<number, number>> {
    const rows = await prisma.$queryRaw<Array<{ time: Date; close: number }>>`
      SELECT c.time, c.close FROM candles_1d c JOIN instruments i ON i.id = c.instrument_id
      WHERE i.symbol = 'AAPL' ORDER BY c.time`;
    return new Map(rows.map((row) => [Math.round(row.time.getTime() / 1000), row.close]));
  }

  it('si lo guardado está en otra escala, recarga el histórico completo en la escala nueva', async () => {
    const { catalogSync, provider, candles, instruments } = build(['AAPL']);
    await catalogSync.run();
    const aapl = (await instruments.listTracked()).find((entry) => entry.symbol === 'AAPL')!;
    const full = await provider.getCandles('AAPL', '1d', { limit: 5000 });
    // Histórico como lo dejó el proveedor antes del split: todo 4 veces más caro.
    await candles.upsert(
      '1d',
      aapl.id,
      full.map((candle) => ({
        ...candle,
        open: candle.open * 4,
        high: candle.high * 4,
        low: candle.low * 4,
        close: candle.close * 4,
      })),
    );

    const logger = recordingLogger();
    const handler = new DailySyncHandler({
      logger,
      now: () => now,
      isStopping: () => false,
      provider,
      instruments,
      candles,
      sink: new RedisQuoteSink(
        redis,
        new PrismaQuoteStore(prisma),
        () => now,
        TEST_CHANNELS.quotes,
      ),
      getDailyOnlySymbols: () => [],
      marker: new RedisDailySyncMarker(redis, logger),
      dataKind: 'mock',
      retryGuard: new RedisHistoryRetryGuard(redis, logger),
    });
    const summary = await handler.run({ scope: 'markets' });

    expect(summary).toMatchObject({ symbols: 1, failures: 0 });
    expect(logger.text('warn')).toContain('AAPL parece haber tenido un split');
    expect(logger.text('log')).toContain('histórico diario de AAPL recargado');
    const stored = await seededCloses();
    expect(stored.size).toBe(full.length);
    for (const candle of full) {
      expect(stored.get(candle.time)).toBeCloseTo(candle.close, 6);
    }
  });

  it('con el histórico en la misma escala no recarga: solo escribe las 10 velas recientes', async () => {
    const { catalogSync, provider, candles, instruments } = build(['AAPL']);
    await catalogSync.run();
    const aapl = (await instruments.listTracked()).find((entry) => entry.symbol === 'AAPL')!;
    const full = await provider.getCandles('AAPL', '1d', { limit: 5000 });
    // 30 sesiones en la escala del proveedor: coinciden con las 10 nuevas y no hay nada que recargar.
    await candles.upsert('1d', aapl.id, full.slice(-30));
    const logger = recordingLogger();
    const handler = new DailySyncHandler({
      logger,
      now: () => now,
      isStopping: () => false,
      provider,
      instruments,
      candles,
      sink: new RedisQuoteSink(
        redis,
        new PrismaQuoteStore(prisma),
        () => now,
        TEST_CHANNELS.quotes,
      ),
      getDailyOnlySymbols: () => [],
      marker: new RedisDailySyncMarker(redis, logger),
      dataKind: 'mock',
      retryGuard: new RedisHistoryRetryGuard(redis, logger),
    });

    await handler.run({ scope: 'markets' });

    expect(logger.text('warn')).not.toContain('split');

    expect(await countForSymbol('candles_1d', 'AAPL')).toBe(30);
    expect((await seededCloses()).size).toBe(30);
  });
});

describe('latido (Redis real)', () => {
  it('escribe worker:heartbeat con la hora y vida de 120 s', async () => {
    await new HeartbeatService(redis, () => IN_SESSION, { quoteIntervalSeconds: 1800 }).beat();

    expect(await redis.get('worker:heartbeat')).toBe('2026-11-30T16:00:00.000Z');
    expect(await redis.ttl('worker:heartbeat')).toBeGreaterThan(100);
    expect(await redis.ttl('worker:heartbeat')).toBeLessThanOrEqual(120);
    // El latido renueva el intervalo de cotizaciones que lee la API.
    expect(await redis.get('worker:quote-interval-seconds')).toBe('1800');
    expect(await redis.ttl('worker:quote-interval-seconds')).toBeGreaterThan(100);
  });
});
