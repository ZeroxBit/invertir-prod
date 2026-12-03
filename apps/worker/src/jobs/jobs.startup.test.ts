import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  FakeFavoriteStore,
  FakeInstrumentStore,
  FakeQueue,
  FakeQuoteStore,
  FakeSetRedis,
} from '../../test/helpers/fakes';
import { parseWorkerConfig, type WorkerConfig } from '../config/env.schema';
import { TrackingState } from '../tracking/tracking-state';
import { TrackingService } from '../tracking/tracking.service';
import { JobsStartup } from './jobs.startup';

const NOW = new Date('2026-11-30T16:00:00Z');
const HOUR = 3_600_000;

const env = {
  DATABASE_URL: 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public',
  REDIS_URL: 'redis://localhost:6390',
  TRACKED_SYMBOLS: 'AAPL,EUR/USD',
};

function setup(
  options: { config?: Partial<WorkerConfig>; extraEnv?: Record<string, string> } = {},
) {
  const config = { ...parseWorkerConfig({ ...env, ...options.extraEnv }), ...options.config };
  const queue = new FakeQueue();
  const instruments = new FakeInstrumentStore();
  const quotes = new FakeQuoteStore();
  const favorites = new FakeFavoriteStore();
  const state = new TrackingState(config);
  const tracking = new TrackingService(
    config,
    state,
    favorites,
    instruments,
    queue,
    new FakeSetRedis(),
  );
  const startup = new JobsStartup(config, queue, instruments, quotes, () => NOW, state, tracking);
  tracking.env = { TWELVE_DATA_API_KEY: 'x', ...env, ...options.extraEnv };
  return { startup, queue, instruments, quotes, config, favorites, state, tracking };
}

/** Catálogo con instrumentos de ejemplo, actualizado hace `ageMs`. */
function seedCatalog(instruments: FakeInstrumentStore, ageMs: number) {
  const updatedAt = new Date(NOW.getTime() - ageMs);
  instruments.seed([
    { symbol: 'AAPL', isTracked: true, updatedAt },
    { symbol: 'EUR/USD', type: 'forex', isTracked: true, updatedAt },
    { symbol: 'CSPX.L', type: 'etf', isTracked: true, updatedAt },
    { symbol: 'SXR8.DE', type: 'etf', isTracked: true, updatedAt },
  ]);
}

/** Cotización escrita de todos los ETF irlandeses seguidos hace `ageMs`. */
function seedIrishQuotes(instruments: FakeInstrumentStore, quotes: FakeQuoteStore, ageMs: number) {
  for (const symbol of ['CSPX.L', 'SXR8.DE']) {
    quotes.quotes.set(instruments.idOf(symbol), {
      quote: {} as never,
      writtenAt: new Date(NOW.getTime() - ageMs),
    });
  }
}

describe('JobsStartup', () => {
  beforeAll(() => {
    Logger.overrideLogger(false); // sin ruido en la salida de los tests
  });

  it('registra los cinco jobs periódicos', async () => {
    const { startup, queue } = setup();

    await startup.run();

    expect(queue.schedulers.map((s) => s.id)).toEqual([
      'catalog-sync',
      'quotes-poll',
      'intraday-sync',
      'daily-sync-markets',
      'daily-sync-irish',
    ]);
    expect(queue.schedulers[1]).toMatchObject({ repeat: { every: 10_000 } }); // mock: 10 s
    expect(queue.schedulers[2]).toMatchObject({ repeat: { every: 60_000 } }); // mock: 60 s
    expect(queue.schedulers[3]?.template).toEqual({
      name: 'daily-sync',
      data: { scope: 'markets' },
    });
  });

  it('con instruments vacía encola catalog-sync, backfill y los ETF irlandeses, en ese orden', async () => {
    const { startup, queue } = setup();

    await startup.run();

    expect(queue.added).toEqual([
      { name: 'catalog-sync', data: undefined },
      { name: 'backfill', data: undefined },
      { name: 'daily-sync', data: { scope: 'irish' } },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
  });

  it('con el catálogo de más de 24 h encola catalog-sync', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, 25 * HOUR);
    seedIrishQuotes(instruments, quotes, HOUR);

    await startup.run();

    expect(queue.addedNames).toEqual(['catalog-sync', 'backfill', 'daily-sync', 'quotes-poll']);
  });

  it('con el catálogo reciente NO encola catalog-sync, solo backfill', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, 23 * HOUR);
    seedIrishQuotes(instruments, quotes, HOUR);

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
  });

  it('con el catálogo reciente pero sin cotización de hoy de los ETF irlandeses, los consulta', async () => {
    const { startup, queue, instruments } = setup();
    seedCatalog(instruments, HOUR);

    await startup.run();

    expect(queue.added).toEqual([
      { name: 'backfill', data: undefined },
      { name: 'daily-sync', data: { scope: 'irish' } },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
  });

  it('una cotización irlandesa de ayer no cuenta como de hoy', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, HOUR);
    seedIrishQuotes(instruments, quotes, 17 * HOUR); // hace 17 h: 2026-11-29 23:00 UTC

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
  });

  it('si falta la cotización de hoy de solo uno de los ETF irlandeses, los consulta', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, HOUR);
    seedIrishQuotes(instruments, quotes, HOUR);
    quotes.quotes.delete(instruments.idOf('SXR8.DE'));

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
  });

  it('sin ETF irlandeses seguidos no encola daily-sync', async () => {
    const { startup, queue, instruments } = setup({ extraEnv: { TRACK_IRISH_ETFS: 'false' } });
    seedCatalog(instruments, HOUR);

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
  });

  it('el sondeo puntual de cotizaciones va siempre el último, tras catalog-sync y backfill', async () => {
    const { startup, queue } = setup();

    await startup.run();

    expect(queue.addedNames.at(-1)).toBe('quotes-poll');
    expect(queue.added.at(-1)?.data).toEqual({ staleOnly: true });
    expect(queue.addedNames.indexOf('quotes-poll')).toBeGreaterThan(
      queue.addedNames.indexOf('backfill'),
    );
    expect(queue.addedNames.filter((name) => name === 'quotes-poll')).toHaveLength(1);
  });

  it('alinea is_tracked con TRACKED_SYMBOLS aunque el catálogo sea reciente', async () => {
    const { startup, instruments } = setup({
      extraEnv: { TRACKED_SYMBOLS: 'MSFT', TRACK_IRISH_ETFS: 'false' },
    });
    seedCatalog(instruments, HOUR);
    instruments.seed([{ symbol: 'MSFT' }]);

    await startup.run();

    expect(instruments.rows.get('MSFT')?.isTracked).toBe(true);
    expect(instruments.rows.get('AAPL')?.isTracked).toBe(false);
  });

  describe('con favoritos', () => {
    it('los favoritos entran en is_tracked al arrancar (aparecen en la portada) sin duplicar jobs', async () => {
      const { startup, queue, instruments, favorites } = setup({
        extraEnv: { TRACK_IRISH_ETFS: 'false' },
      });
      seedCatalog(instruments, HOUR);
      instruments.seed([{ symbol: 'AMD' }, { symbol: 'KO' }]);
      favorites.favorites = ['AMD', 'KO'];

      await startup.run();

      expect(instruments.rows.get('AMD')?.isTracked).toBe(true);
      expect(instruments.rows.get('KO')?.isTracked).toBe(true);
      // Solo los jobs de arranque de siempre: el cálculo inicial no encola un backfill propio.
      expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
    });

    it('un ETF irlandés favorito (sin TRACK_IRISH_ETFS) hace que se consulten los irlandeses al arrancar', async () => {
      const { startup, queue, instruments, favorites } = setup({
        extraEnv: { TRACK_IRISH_ETFS: 'false' },
      });
      seedCatalog(instruments, HOUR);
      favorites.favorites = ['CSPX.L'];

      await startup.run();

      expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
    });

    it('con un proveedor real los schedulers se registran con los intervalos adaptados al presupuesto', async () => {
      const { startup, queue, instruments, favorites, state } = setup({
        extraEnv: {
          MARKET_DATA_PROVIDER: 'live',
          TRACK_IRISH_ETFS: 'false',
          TRACKED_SYMBOLS: 'AAPL,EUR/USD,BTC/USD,MSFT,NVDA,AMZN,GOOGL,META,TSLA,SPY,QQQ,DIA,IWM',
        },
      });
      seedCatalog(instruments, HOUR);
      const many = Array.from({ length: 30 }, (_, i) => `FAV${i}`);
      instruments.seed(many.map((symbol) => ({ symbol })));
      favorites.favorites = many;

      await startup.run();

      expect(state.quoteIntervalSeconds).toBe(5400);
      const byId = Object.fromEntries(queue.schedulers.map((s) => [s.id, s.repeat]));
      expect(byId['quotes-poll']).toEqual({ every: 5_400_000 });
      expect(byId['intraday-sync']).toEqual({ every: 3_600_000 });
    });

    it('con el mock los schedulers usan los intervalos de siempre (10 s y 60 s)', async () => {
      const { startup, queue, instruments, favorites } = setup();
      seedCatalog(instruments, HOUR);
      instruments.seed(Array.from({ length: 30 }, (_, i) => ({ symbol: `FAV${i}` })));
      favorites.favorites = Array.from({ length: 30 }, (_, i) => `FAV${i}`);

      await startup.run();

      const byId = Object.fromEntries(queue.schedulers.map((s) => [s.id, s.repeat]));
      expect(byId['quotes-poll']).toEqual({ every: 10_000 });
      expect(byId['intraday-sync']).toEqual({ every: 60_000 });
    });
  });
});
