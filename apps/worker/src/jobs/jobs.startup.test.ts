import { IRISH_ETFS, MockMarketDataProvider } from '@invertir/market-data';
import type { Instrument } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  FakeAlertStore,
  FakeCatalogKindStore,
  FakeDailySyncMarker,
  FakeFavoriteStore,
  FakeInstrumentStore,
  FakePortfolioStore,
  FakeQueue,
  FakeQuoteStore,
  FakeSetRedis,
  recordingLogger,
} from '../../test/helpers/fakes';
import { createWorld, marketError } from '../../test/helpers/world';
import { parseWorkerConfig, type WorkerConfig } from '../config/env.schema';
import { dataKindOf, type DataKind } from '../data-kind/data-kind';
import { TrackingState } from '../tracking/tracking-state';
import { TrackingService } from '../tracking/tracking.service';
import { CatalogSyncHandler } from './handlers/catalog-sync.handler';
import { DailySyncHandler } from './handlers/daily-sync.handler';
import { JobsStartup } from './jobs.startup';

const NOW = new Date('2026-11-30T16:00:00Z');
const HOUR = 3_600_000;

const env = {
  DATABASE_URL: 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public',
  REDIS_URL: 'redis://localhost:6390',
  TRACKED_SYMBOLS: 'AAPL,EUR/USD',
};

function setup(
  options: {
    config?: Partial<WorkerConfig>;
    extraEnv?: Record<string, string>;
    /** Hora del arranque (por defecto, {@link NOW}). */
    now?: Date;
    /**
     * Cuándo terminó bien el último `daily-sync` de mercados con datos simulados: por defecto, ahora
     * (al día, para que los tests de los demás jobs de arranque no lo vean); `null` = sin marca.
     */
    markerAt?: Date | null;
    /** Marca compartida entre varios arranques seguidos. */
    marker?: FakeDailySyncMarker;
    /**
     * Con qué tipo de datos se sincronizó el catálogo por última vez: por defecto, el del proveedor
     * configurado (al día, para que los tests de los demás jobs de arranque no lo vean).
     */
    catalogKind?: FakeCatalogKindStore;
    /** Almacén de instrumentos compartido entre varios arranques seguidos. */
    instruments?: FakeInstrumentStore;
  } = {},
) {
  const now = options.now ?? NOW;
  const marker = options.marker ?? new FakeDailySyncMarker();
  if (options.marker === undefined && options.markerAt !== null) {
    marker.marks.set('markets', { kind: 'mock', at: options.markerAt ?? NOW });
  }
  const config = { ...parseWorkerConfig({ ...env, ...options.extraEnv }), ...options.config };
  const queue = new FakeQueue();
  const instruments = options.instruments ?? new FakeInstrumentStore();
  const catalogKind =
    options.catalogKind ?? new FakeCatalogKindStore(dataKindOf(config.marketDataProvider));
  const quotes = new FakeQuoteStore();
  const favorites = new FakeFavoriteStore();
  const state = new TrackingState(config);
  const tracking = new TrackingService(
    config,
    state,
    favorites,
    new FakePortfolioStore(),
    new FakeAlertStore(),
    instruments,
    queue,
    new FakeSetRedis(),
  );
  const startup = new JobsStartup(
    config,
    queue,
    instruments,
    quotes,
    () => now,
    state,
    tracking,
    marker,
    catalogKind,
  );
  tracking.env = { TWELVE_DATA_API_KEY: 'x', ...env, ...options.extraEnv };
  startup.env = { ...env, ...options.extraEnv }; // sin la clave de Alpha Vantage salvo que se pase
  return {
    startup,
    queue,
    instruments,
    quotes,
    config,
    favorites,
    state,
    tracking,
    marker,
    catalogKind,
  };
}

/** Catálogo con instrumentos de ejemplo, actualizado hace `ageMs`. */
function seedCatalog(instruments: FakeInstrumentStore, ageMs: number, now: Date = NOW) {
  const updatedAt = new Date(now.getTime() - ageMs);
  instruments.seed([
    { symbol: 'AAPL', isTracked: true, updatedAt },
    { symbol: 'EUR/USD', type: 'forex', isTracked: true, updatedAt },
    { symbol: 'CSPX.L', type: 'etf', isTracked: true, updatedAt },
    { symbol: 'EXUS.DE', type: 'etf', isTracked: true, updatedAt },
  ]);
}

/** Cotización escrita de todos los ETF irlandeses seguidos hace `ageMs`. */
function seedIrishQuotes(
  instruments: FakeInstrumentStore,
  quotes: FakeQuoteStore,
  ageMs: number,
  now: Date = NOW,
) {
  for (const symbol of ['CSPX.L', 'EXUS.DE']) {
    quotes.quotes.set(instruments.idOf(symbol), {
      quote: {} as never,
      writtenAt: new Date(now.getTime() - ageMs),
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
      { name: 'daily-sync', data: { scope: 'irish', symbols: ['CSPX.L', 'EXUS.DE'] } },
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
    quotes.quotes.delete(instruments.idOf('EXUS.DE'));

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
    // Solo el que falta: los demás ya gastaron su petición de Alpha Vantage hoy.
    expect(queue.added[1]?.data).toEqual({ scope: 'irish', symbols: ['EXUS.DE'] });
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

  describe('ETF irlandeses seguidos que faltan en la BD', () => {
    const LIVE_WITH_KEY = { MARKET_DATA_PROVIDER: 'live', ALPHA_VANTAGE_API_KEY: 'av-clave' };
    const NEW_ETF = 'EXUS.DE';
    const IRISH = IRISH_ETFS.map((entry) => entry.instrument.symbol);

    /** `setup` con la marca del `daily-sync` de mercados al día para el tipo de datos del proveedor. */
    function setupFor(
      extraEnv: Record<string, string>,
      instruments?: FakeInstrumentStore,
    ): ReturnType<typeof setup> {
      const marker = new FakeDailySyncMarker();
      const kind = extraEnv.MARKET_DATA_PROVIDER === undefined ? 'mock' : 'real';
      marker.marks.set('markets', { kind, at: NOW });
      return setup({ extraEnv, marker, ...(instruments ? { instruments } : {}) });
    }

    /** BD con AAPL y todos los ETF irlandeses menos `without`, con cotización de hoy de los que hay. */
    function seedWorld(
      instruments: FakeInstrumentStore,
      quotes: FakeQuoteStore,
      without: readonly string[] = [],
    ) {
      const updatedAt = new Date(NOW.getTime() - HOUR);
      instruments.seed([
        { symbol: 'AAPL', isTracked: true, updatedAt },
        { symbol: 'EUR/USD', type: 'forex', isTracked: true, updatedAt },
        ...IRISH.filter((symbol) => !without.includes(symbol)).map((symbol) => ({
          symbol,
          type: 'etf' as const,
          isTracked: true,
          updatedAt,
        })),
      ]);
      for (const symbol of IRISH.filter((item) => !without.includes(item))) {
        quotes.quotes.set(instruments.idOf(symbol), {
          quote: {} as never,
          writtenAt: new Date(NOW.getTime() - HOUR),
        });
      }
    }

    /** Anota cada llamada a `upsertCatalog` (los símbolos que se escriben y los que se marcan seguidos). */
    function spyOnUpserts(instruments: FakeInstrumentStore) {
      const upserts: Array<{ symbols: string[]; tracked: string[]; written: Instrument[] }> = [];
      const original = instruments.upsertCatalog.bind(instruments);
      instruments.upsertCatalog = async (list, tracked) => {
        upserts.push({
          symbols: list.map((i) => i.symbol),
          tracked: [...tracked],
          written: [...list],
        });
        return original(list, tracked);
      };
      return upserts;
    }

    it('lo crea desde la lista local (sin catalog-sync) y pide solo ese: histórico y cotización', async () => {
      const { startup, queue, instruments, quotes } = setupFor(LIVE_WITH_KEY);
      seedWorld(instruments, quotes, [NEW_ETF]);
      const before = instruments.rows.get('CSPX.L');
      const upserts = spyOnUpserts(instruments);

      await startup.run();

      expect(upserts).toHaveLength(1);
      expect(upserts[0]?.symbols).toEqual([NEW_ETF]);
      expect(upserts[0]?.tracked).toContain(NEW_ETF);
      // Se escribe la entrada de la lista curada tal cual: Xetra, euros e ISIN.
      expect(upserts[0]?.written[0]).toMatchObject({
        symbol: NEW_ETF,
        exchange: 'XETRA',
        currency: 'EUR',
        micCode: 'XETR',
        isin: 'IE0006WW1TQ4',
      });
      expect(instruments.rows.get(NEW_ETF)).toMatchObject({
        type: 'etf',
        isTracked: true,
        isActive: true,
      });
      expect(instruments.rows.get('CSPX.L')).toEqual(before); // las demás filas no se tocan
      expect(queue.added).toEqual([
        { name: 'backfill', data: undefined },
        { name: 'daily-sync', data: { scope: 'irish', symbols: [NEW_ETF] } },
        { name: 'quotes-poll', data: { staleOnly: true } },
      ]);
    });

    it('un ETF retirado de la lista (EXUS.L, ahora EXUS.DE) deja de seguirse al arrancar, pero ni se borra ni se desactiva', async () => {
      const { startup, queue, instruments, quotes } = setupFor(LIVE_WITH_KEY);
      seedWorld(instruments, quotes, [NEW_ETF]);
      instruments.seed([{ symbol: 'EXUS.L', type: 'etf', isTracked: true }]);
      const oldId = instruments.idOf('EXUS.L');

      await startup.run();

      // `syncTrackedFlags` (recálculo del arranque): ya no está en la lista de seguidos...
      expect(instruments.rows.get('EXUS.L')).toMatchObject({ id: oldId, isTracked: false });
      // ...pero sigue activo: solo `catalog-sync` desactiva (y nunca borra).
      expect(instruments.rows.get('EXUS.L')?.isActive).toBe(true);
      // Y el arranque crea EXUS.DE y pide solo ese.
      expect(instruments.rows.get(NEW_ETF)).toMatchObject({ isTracked: true, isActive: true });
      expect(queue.added[1]).toEqual({
        name: 'daily-sync',
        data: { scope: 'irish', symbols: [NEW_ETF] },
      });
    });

    it('lo crea antes de encolar el backfill, para que este ya lo encuentre', async () => {
      const { startup, queue, instruments, quotes } = setupFor(LIVE_WITH_KEY);
      seedWorld(instruments, quotes, [NEW_ETF]);
      let existedWhenQueued: boolean | undefined;
      const add = queue.add.bind(queue);
      queue.add = async (name, data) => {
        if (name === 'backfill') existedWhenQueued = instruments.rows.has(NEW_ETF);
        return add(name, data);
      };

      await startup.run();

      expect(existedWhenQueued).toBe(true);
    });

    it('con todos presentes no hace nada nuevo', async () => {
      const { startup, queue, instruments, quotes } = setupFor(LIVE_WITH_KEY);
      seedWorld(instruments, quotes);
      const upserts = spyOnUpserts(instruments);

      await startup.run();

      expect(upserts).toEqual([]);
      expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
    });

    it('no se repite: tras crearlo, el siguiente arranque ya no escribe nada', async () => {
      const first = setupFor(LIVE_WITH_KEY);
      seedWorld(first.instruments, first.quotes, [NEW_ETF]);
      const upserts = spyOnUpserts(first.instruments);
      await first.startup.run();

      const second = setupFor(LIVE_WITH_KEY, first.instruments);
      await second.startup.run();

      expect(upserts).toHaveLength(1);
    });

    it('si el ETF está en la BD pero inactivo, se reactiva', async () => {
      const { startup, instruments, quotes } = setupFor(LIVE_WITH_KEY);
      seedWorld(instruments, quotes, [NEW_ETF]);
      instruments.seed([{ symbol: NEW_ETF, type: 'etf', isActive: false }]);

      await startup.run();

      expect(instruments.rows.get(NEW_ETF)).toMatchObject({ isActive: true, isTracked: true });
    });

    it('con el catálogo caducado no crea nada por su cuenta: lo hará catalog-sync, y se piden todos como siempre', async () => {
      const { startup, queue, instruments, quotes } = setupFor(LIVE_WITH_KEY);
      seedWorld(instruments, quotes, [NEW_ETF]);
      for (const row of instruments.rows.values())
        row.updatedAt = new Date(NOW.getTime() - 25 * HOUR);
      const upserts = spyOnUpserts(instruments);

      await startup.run();

      expect(upserts).toEqual([]);
      expect(queue.added).toEqual([
        { name: 'catalog-sync', data: undefined },
        { name: 'backfill', data: undefined },
        { name: 'daily-sync', data: { scope: 'irish' } },
        { name: 'quotes-poll', data: { staleOnly: true } },
      ]);
    });

    it.each([
      ['con Alpha Vantage sin clave', { MARKET_DATA_PROVIDER: 'live' }],
      ['con la clave en blanco', { MARKET_DATA_PROVIDER: 'live', ALPHA_VANTAGE_API_KEY: '  ' }],
      ['con el mock', {}],
      [
        'con twelvedata (no sigue irlandeses)',
        { MARKET_DATA_PROVIDER: 'twelvedata', ALPHA_VANTAGE_API_KEY: 'av-clave' },
      ],
    ])(
      '%s no crea nada: ni filas, ni catalog-sync, ni bucles al reiniciar',
      async (_name, extraEnv) => {
        const first = setupFor(extraEnv);
        seedWorld(first.instruments, first.quotes, [NEW_ETF]);
        const upserts = spyOnUpserts(first.instruments);

        await first.startup.run();
        const second = setupFor(extraEnv, first.instruments);
        await second.startup.run();

        expect(upserts).toEqual([]);
        expect(first.instruments.rows.has(NEW_ETF)).toBe(false);
        expect(first.queue.addedNames).not.toContain('catalog-sync');
        expect(second.queue.addedNames).not.toContain('catalog-sync');
      },
    );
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

/**
 * Recuperación del `daily-sync` de mercados perdido con el worker apagado. Los tests de «varios
 * arranques» ejecutan de verdad `DailySyncHandler` con el mismo reloj y la misma marca, para contar
 * las peticiones al proveedor (los créditos).
 *
 * Calendario de 2026: el 1 de diciembre es martes; el 4, viernes; el 5, sábado; el 6, domingo; el 7,
 * lunes. El scheduler corre `daily-sync` a las 22:15 UTC todos los días.
 */
describe('JobsStartup: recuperación de daily-sync de mercados', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  const SYMBOLS = ['AAPL', 'MSFT', 'KO', 'EUR/USD', 'BTC/USD'];
  const MARKETS_ENV = { TRACK_IRISH_ETFS: 'false', TRACKED_SYMBOLS: SYMBOLS.join(',') };
  const at = (iso: string) => new Date(iso);
  const marketsJobs = (queue: FakeQueue) =>
    queue.added.filter((job) => job.name === 'daily-sync' && job.data?.scope === 'markets');

  /** Arranque a la hora `now`, con el catálogo reciente y sin ETF irlandeses. */
  async function boot(
    now: Date,
    options: {
      markerAt?: Date | null;
      marker?: FakeDailySyncMarker;
      env?: Record<string, string>;
    } = {},
  ) {
    const parts = setup({ now, extraEnv: { ...MARKETS_ENV, ...options.env }, ...options });
    seedCatalog(parts.instruments, HOUR, now);
    await parts.startup.run();
    return parts;
  }

  /** El worker de verdad: arranca, encola y el handler ejecuta lo encolado, con una marca compartida. */
  async function createSimulation(first: Date, dataKind: DataKind = 'mock') {
    const marker = new FakeDailySyncMarker();
    const world = await createWorld(SYMBOLS, first, { maxCandles: 60 });
    const handler = new DailySyncHandler({
      ...world.context,
      provider: world.provider,
      instruments: world.instruments,
      candles: world.candles,
      sink: world.sink,
      getDailyOnlySymbols: world.getDailyOnlySymbols,
      marker,
      dataKind,
      retryGuard: world.retryGuard,
    });
    /** Arranca a la hora `now` y ejecuta los daily-sync de mercados que haya encolado. */
    const restart = async (now: Date) => {
      world.setNow(now);
      const { queue } = await boot(now, { marker });
      const jobs = marketsJobs(queue);
      let failed = 0;
      for (const job of jobs) {
        try {
          await handler.run(job.data ?? {});
        } catch {
          failed++;
        }
      }
      return { queue, enqueued: jobs.length, failed };
    };
    return {
      marker,
      world,
      handler,
      restart,
      requests: () => world.provider.calls.getCandles.length,
    };
  }

  it('sin marca encola UN daily-sync de mercados, después de backfill y antes del sondeo puntual', async () => {
    const { queue } = await boot(at('2026-12-07T10:00:00Z'), { markerAt: null });

    expect(queue.added).toEqual([
      { name: 'backfill', data: undefined },
      { name: 'daily-sync', data: { scope: 'markets' } },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
  });

  it('con la marca al día no encola nada', async () => {
    // Terminó 5 s después de las 22:15 de ayer; arranque hoy a las 10:00.
    const { queue } = await boot(at('2026-12-07T10:00:00Z'), {
      markerAt: at('2026-12-06T22:15:05Z'),
    });

    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
  });

  it('día laborable perdido: la última hora programada pasó después de la marca y se recupera', async () => {
    // El lunes 22:15 no estaba encendido: la marca es la del domingo; arranca el martes por la mañana.
    const { queue } = await boot(at('2026-12-01T09:00:00Z'), {
      markerAt: at('2026-11-29T22:15:04Z'),
    });

    expect(marketsJobs(queue)).toHaveLength(1);
    expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
  });

  it('viernes perdido y arranque en domingo: una sola recuperación, aunque faltaran el viernes y el sábado', async () => {
    const sim = await createSimulation(at('2026-12-06T12:00:00Z'));
    // Última vez que terminó bien: el jueves 22:15. Se perdieron el viernes y el sábado.
    sim.marker.marks.set('markets', { kind: 'mock', at: at('2026-12-03T22:15:05Z') });

    const sunday = await sim.restart(at('2026-12-06T12:00:00Z'));
    const again = await sim.restart(at('2026-12-06T12:05:00Z'));

    expect(sunday.enqueued).toBe(1);
    expect(again.enqueued).toBe(0);
    // Una sola pasada: una petición por símbolo.
    expect(sim.requests()).toBe(SYMBOLS.length);
  });

  it('el sábado por la noche, con la marca del jueves, también se recupera una vez', async () => {
    const { queue } = await boot(at('2026-12-05T23:00:00Z'), {
      markerAt: at('2026-12-03T22:15:05Z'),
    });

    expect(marketsJobs(queue)).toHaveLength(1);
  });

  it('arranque a las 22:10 no encola (aún no toca) y a las 22:20 sí (la de las 22:15 se perdió)', async () => {
    const yesterday = at('2026-12-06T22:15:05Z');

    const before = await boot(at('2026-12-07T22:10:00Z'), { markerAt: yesterday });
    const after = await boot(at('2026-12-07T22:20:00Z'), { markerAt: yesterday });

    expect(marketsJobs(before.queue)).toHaveLength(0);
    expect(marketsJobs(after.queue)).toHaveLength(1);
  });

  it('una marca anotada antes de las 22:15 (p. ej. una recuperación a las 22:10) no cubre la de las 22:15', async () => {
    const { queue } = await boot(at('2026-12-07T22:20:00Z'), {
      markerAt: at('2026-12-07T22:10:00Z'),
    });

    expect(marketsJobs(queue)).toHaveLength(1);
  });

  it('varios reinicios seguidos: solo el primero gasta créditos', async () => {
    const sim = await createSimulation(at('2026-12-07T10:00:00Z'));

    const runs = [];
    for (const minute of ['00', '01', '02', '03', '04']) {
      runs.push(await sim.restart(at(`2026-12-07T10:${minute}:00Z`)));
    }

    expect(runs.map((run) => run.enqueued)).toEqual([1, 0, 0, 0, 0]);
    expect(sim.requests()).toBe(SYMBOLS.length); // una pasada, no cinco
  });

  it('fallo total: no se da por hecho, el siguiente arranque lo reintenta y, al salir bien, deja de hacerlo', async () => {
    const sim = await createSimulation(at('2026-12-07T10:00:00Z'));
    for (const symbol of SYMBOLS)
      sim.world.provider.candleErrors.set(symbol, marketError('network'));

    const first = await sim.restart(at('2026-12-07T10:00:00Z'));
    const second = await sim.restart(at('2026-12-07T10:01:00Z'));
    sim.world.provider.candleErrors.clear();
    const third = await sim.restart(at('2026-12-07T10:02:00Z'));
    const fourth = await sim.restart(at('2026-12-07T10:03:00Z'));

    expect([first, second, third, fourth].map((run) => run.enqueued)).toEqual([1, 1, 1, 0]);
    expect([first, second, third, fourth].map((run) => run.failed)).toEqual([1, 1, 0, 0]);
  });

  it('fallo parcial pequeño (un símbolo roto de cinco): se da por hecho y los reinicios siguientes no gastan nada', async () => {
    const sim = await createSimulation(at('2026-12-07T10:00:00Z'));
    sim.world.provider.candleErrors.set('KO', marketError('network'));

    const runs = [];
    for (const minute of ['00', '01', '02']) {
      runs.push(await sim.restart(at(`2026-12-07T10:${minute}:00Z`)));
    }

    expect(runs.map((run) => run.enqueued)).toEqual([1, 0, 0]);
    expect(runs.map((run) => run.failed)).toEqual([0, 0, 0]);
    expect(sim.requests()).toBe(SYMBOLS.length);
  });

  it('fallo parcial grande (la mayoría falla por causas transitorias): no se da por hecho y se reintenta al arrancar', async () => {
    const sim = await createSimulation(at('2026-12-07T10:00:00Z'));
    for (const symbol of ['AAPL', 'MSFT', 'KO'])
      sim.world.provider.candleErrors.set(symbol, marketError('rate_limit'));

    const first = await sim.restart(at('2026-12-07T10:00:00Z'));
    const second = await sim.restart(at('2026-12-07T10:01:00Z'));

    expect([first.enqueued, second.enqueued]).toEqual([1, 1]);
  });

  it('cambio de mock a real: la marca de datos simulados no impide la primera sincronización real', async () => {
    const marker = new FakeDailySyncMarker();
    marker.marks.set('markets', { kind: 'mock', at: at('2026-12-07T09:59:00Z') });

    const real = await boot(at('2026-12-07T10:00:00Z'), {
      marker,
      env: { MARKET_DATA_PROVIDER: 'live' },
    });
    const mock = await boot(at('2026-12-07T10:00:00Z'), { marker });

    expect(marketsJobs(real.queue)).toHaveLength(1);
    expect(marketsJobs(mock.queue)).toHaveLength(0);
  });

  it('cambio de real a mock: tampoco se fía de la marca de datos reales', async () => {
    const marker = new FakeDailySyncMarker();
    marker.marks.set('markets', { kind: 'real', at: at('2026-12-07T09:59:00Z') });

    const mock = await boot(at('2026-12-07T10:00:00Z'), { marker });
    const real = await boot(at('2026-12-07T10:00:00Z'), {
      marker,
      env: { MARKET_DATA_PROVIDER: 'live' },
    });

    expect(marketsJobs(mock.queue)).toHaveLength(1);
    expect(marketsJobs(real.queue)).toHaveLength(0);
  });

  it('con catálogo vacío y ETF irlandeses el orden es catalog-sync, backfill, mercados, irlandeses, sondeo', async () => {
    const now = at('2026-12-07T10:00:00Z');
    const { startup, queue } = setup({ now, markerAt: null });

    await startup.run();

    expect(queue.added).toEqual([
      { name: 'catalog-sync', data: undefined },
      { name: 'backfill', data: undefined },
      { name: 'daily-sync', data: { scope: 'markets' } },
      { name: 'daily-sync', data: { scope: 'irish' } },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
  });

  it('los irlandeses siguen su propia regla: con cotización de hoy no se consultan aunque falte la marca de mercados', async () => {
    const now = at('2026-12-07T10:00:00Z');
    const { startup, queue, instruments, quotes } = setup({ now, markerAt: null });
    seedCatalog(instruments, HOUR, now);
    seedIrishQuotes(instruments, quotes, HOUR, now);

    await startup.run();

    expect(queue.added.map((job) => job.data?.scope)).toEqual([undefined, 'markets', undefined]);
  });

  it('la marca de los irlandeses no se consulta: manda la cotización escrita hoy', async () => {
    const now = at('2026-12-07T10:00:00Z');
    const { startup, queue, instruments, marker } = setup({ now, markerAt: now });
    seedCatalog(instruments, HOUR, now);
    marker.marks.set('irish', { kind: 'mock', at: at('2026-12-07T07:00:30Z') });

    await startup.run();

    expect(queue.added.map((job) => job.data?.scope)).toEqual([undefined, 'irish', undefined]);
  });

  it('si solo se siguen ETF irlandeses no hay daily-sync de mercados que recuperar', async () => {
    const { queue } = await boot(at('2026-12-07T10:00:00Z'), {
      markerAt: null,
      env: { TRACKED_SYMBOLS: 'CSPX.L', TRACK_IRISH_ETFS: 'false' },
    });

    expect(marketsJobs(queue)).toHaveLength(0);
  });

  it('si la marca no se puede leer (Redis caído: «sin marca») se recupera una vez y el arranque sigue con sus schedulers y su sondeo', async () => {
    const parts = setup({ now: at('2026-12-07T10:00:00Z'), markerAt: null });
    parts.marker.lastDone = async () => undefined; // lo que devuelve la de Redis si falla al leer

    await parts.startup.run();

    expect(parts.queue.schedulers).toHaveLength(5);
    expect(marketsJobs(parts.queue)).toHaveLength(1);
  });
});

/**
 * `market-data:reset` no toca `instruments`: tras usar el mock, el catálogo (31 filas recién
 * actualizadas) no debe darse por fresco con datos reales. El arranque compara el tipo de datos de la
 * última sincronización de catálogo que terminó bien con el actual.
 */
describe('JobsStartup: catálogo de otro tipo de datos', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  const START = new Date('2026-12-07T10:00:00Z');
  const LIVE = { MARKET_DATA_PROVIDER: 'live', TRACK_IRISH_ETFS: 'false' };
  const MOCK = { TRACK_IRISH_ETFS: 'false' };

  /** Arranque con el catálogo actualizado hace 1 h (muy por debajo de las 24 h). */
  async function boot(options: {
    env: Record<string, string>;
    catalogKind: DataKind | undefined;
    now?: Date;
  }) {
    const now = options.now ?? START;
    const parts = setup({
      now,
      extraEnv: options.env,
      markerAt: now,
      catalogKind: new FakeCatalogKindStore(options.catalogKind),
    });
    seedCatalog(parts.instruments, HOUR, now);
    await parts.startup.run();
    return parts;
  }

  it('mock a real con el catálogo reciente: lo sincroniza, y antes del backfill', async () => {
    const { queue } = await boot({ env: LIVE, catalogKind: 'mock' });

    expect(queue.addedNames.slice(0, 2)).toEqual(['catalog-sync', 'backfill']);
  });

  it('real a real con el catálogo reciente: no lo sincroniza', async () => {
    const { queue } = await boot({ env: LIVE, catalogKind: 'real' });

    expect(queue.addedNames).not.toContain('catalog-sync');
    expect(queue.addedNames[0]).toBe('backfill');
  });

  it('mock a mock con el catálogo reciente: no lo sincroniza', async () => {
    const { queue } = await boot({ env: MOCK, catalogKind: 'mock' });

    expect(queue.addedNames).not.toContain('catalog-sync');
  });

  it('sin registro (instalación anterior) lo sincroniza una vez, con datos simulados o reales', async () => {
    const mock = await boot({ env: MOCK, catalogKind: undefined });
    const real = await boot({ env: LIVE, catalogKind: undefined });

    expect(mock.queue.addedNames.slice(0, 2)).toEqual(['catalog-sync', 'backfill']);
    expect(real.queue.addedNames.slice(0, 2)).toEqual(['catalog-sync', 'backfill']);
  });

  it('real a mock con el catálogo reciente: también lo sincroniza', async () => {
    const { queue } = await boot({ env: MOCK, catalogKind: 'real' });

    expect(queue.addedNames.slice(0, 2)).toEqual(['catalog-sync', 'backfill']);
  });

  it('un catálogo de más de 24 h se sigue sincronizando aunque el tipo coincida', async () => {
    const parts = setup({ now: START, extraEnv: MOCK, markerAt: START });
    seedCatalog(parts.instruments, 25 * HOUR, START);

    await parts.startup.run();

    expect(parts.queue.addedNames.slice(0, 2)).toEqual(['catalog-sync', 'backfill']);
  });

  /**
   * El worker de verdad: arranca, encola y el handler de catalog-sync ejecuta lo encolado, con el
   * mismo almacén de instrumentos y el mismo registro. El catálogo de partida es el simulado.
   */
  function createSimulation(options: { failing?: boolean } = {}) {
    const instruments = new FakeInstrumentStore();
    const catalogKind = new FakeCatalogKindStore('mock');
    const marker = new FakeDailySyncMarker();
    const provider = new MockMarketDataProvider({ now: () => START });
    if (options.failing) {
      provider.listInstruments = async () => {
        throw new Error('Twelve Data no responde');
      };
    }
    instruments.seed(
      Array.from({ length: 31 }, (_, i) => ({ symbol: `MOCK${i}`, updatedAt: START })),
    );
    const handler = (now: Date) => {
      instruments.now = now;
      return new CatalogSyncHandler({
        provider,
        instruments,
        getTrackedSymbols: () => [],
        enqueue: async () => undefined,
        recalculateTracking: async () => undefined,
        catalogKind,
        dataKind: 'real',
        logger: recordingLogger(),
        now: () => now,
        isStopping: () => false,
      });
    };
    /** Arranca (con datos reales) a la hora `now` y ejecuta los catalog-sync encolados. */
    const restart = async (now: Date) => {
      const parts = setup({
        now,
        extraEnv: { ...LIVE, TRACKED_SYMBOLS: 'AAPL' },
        marker,
        instruments,
        catalogKind,
      });
      await parts.startup.run();
      const jobs = parts.queue.added.filter((job) => job.name === 'catalog-sync');
      let failed = 0;
      for (let i = 0; i < jobs.length; i++) {
        try {
          await handler(now).run();
        } catch {
          failed++;
        }
      }
      return { enqueued: jobs.length, failed };
    };
    return { instruments, catalogKind, restart };
  }

  it('cinco reinicios seguidos tras pasar a datos reales: el catálogo se sincroniza una sola vez', async () => {
    const sim = createSimulation();

    const runs = [];
    for (const minute of ['00', '01', '02', '03', '04']) {
      runs.push(await sim.restart(new Date(`2026-12-07T10:${minute}:00Z`)));
    }

    expect(runs.map((run) => run.enqueued)).toEqual([1, 0, 0, 0, 0]);
    expect(sim.catalogKind.recorded).toEqual(['real']);
  });

  it('si la sincronización falla no se registra: el siguiente arranque la reintenta; al salir bien, deja de hacerlo', async () => {
    const sim = createSimulation({ failing: true });

    const first = await sim.restart(new Date('2026-12-07T10:00:00Z'));
    const second = await sim.restart(new Date('2026-12-07T10:01:00Z'));

    expect([first, second]).toEqual([
      { enqueued: 1, failed: 1 },
      { enqueued: 1, failed: 1 },
    ]);
    expect(sim.catalogKind.recorded).toEqual([]);
    expect(sim.catalogKind.kind).toBe('mock'); // el registro sigue siendo el del catálogo simulado
  });
});
