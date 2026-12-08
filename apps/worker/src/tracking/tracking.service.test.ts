import { IRISH_ETFS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import {
  FakeAlertStore,
  FakeFavoriteStore,
  FakeInstrumentStore,
  FakePortfolioStore,
  FakeQueue,
  FakeSetRedis,
  recordingLogger,
} from '../../test/helpers/fakes';
import { parseWorkerConfig } from '../config/env.schema';
import { TrackingState } from './tracking-state';
import { TrackingService } from './tracking.service';

const baseEnv = {
  DATABASE_URL: 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public',
  REDIS_URL: 'redis://localhost:6390',
  TRACKED_SYMBOLS: 'AAPL,EUR/USD',
  TRACK_IRISH_ETFS: 'false',
};

/** Acciones del catálogo falso: todas existen como instrumentos activos. */
const CATALOG = [
  'AAPL',
  'EUR/USD',
  'GBP/USD',
  'USD/MXN',
  'AMD',
  'KO',
  'DIS',
  'JPM',
  'XOM',
  'NFLX',
  'MSFT',
  'NVDA',
  ...IRISH_ETFS.map((entry) => entry.instrument.symbol),
];

function setup(env: Record<string, string> = {}) {
  const config = parseWorkerConfig({ ...baseEnv, ...env });
  const favorites = new FakeFavoriteStore();
  const portfolio = new FakePortfolioStore();
  const alerts = new FakeAlertStore();
  const instruments = new FakeInstrumentStore();
  instruments.seed(
    CATALOG.map((symbol) => ({
      symbol,
      type: symbol.includes('/') ? ('forex' as const) : ('stock' as const),
    })),
  );
  const queue = new FakeQueue();
  const redis = new FakeSetRedis();
  const state = new TrackingState(config);
  const service = new TrackingService(
    config,
    state,
    favorites,
    portfolio,
    alerts,
    instruments,
    queue,
    redis,
  );
  const logger = recordingLogger();
  service.logger = logger;
  service.env = { TWELVE_DATA_API_KEY: 'x', ...env };
  const tracked = () =>
    [...instruments.rows.values()].filter((row) => row.isTracked).map((row) => row.symbol);
  return {
    service,
    config,
    favorites,
    portfolio,
    alerts,
    instruments,
    queue,
    redis,
    state,
    logger,
    tracked,
  };
}

/** Favoritos inventados que existen en el catálogo falso. */
async function addInstruments(
  instruments: FakeInstrumentStore,
  count: number,
  prefix = 'FAV',
): Promise<string[]> {
  const symbols = Array.from({ length: count }, (_, i) => `${prefix}${i}`);
  instruments.seed(symbols.map((symbol) => ({ symbol })));
  return symbols;
}

describe('TrackingService: seguidos', () => {
  it('al arrancar los favoritos entran en is_tracked junto a TRACKED_SYMBOLS', async () => {
    const { service, favorites, tracked, state } = setup();
    favorites.favorites = ['AMD', 'KO'];

    await service.recalculate('arranque', { enqueue: false, reschedule: false });

    expect(tracked().sort()).toEqual(['AAPL', 'AMD', 'EUR/USD', 'KO']);
    expect(state.symbols).toEqual(['AAPL', 'EUR/USD', 'AMD', 'KO']);
    expect(state.favorites).toEqual(['AMD', 'KO']);
  });

  it('sin favoritos solo se siguen los de la configuración', async () => {
    const { service, tracked } = setup();

    await service.recalculate('arranque');

    expect(tracked().sort()).toEqual(['AAPL', 'EUR/USD']);
  });

  it('un favorito nuevo se añade; quitarlo lo desmarca, pero no si está en TRACKED_SYMBOLS', async () => {
    const { service, favorites, tracked } = setup();
    await service.recalculate('arranque', { enqueue: false });

    favorites.favorites = ['AMD', 'AAPL'];
    const added = await service.recalculate('favorito añadido');
    expect(added.added).toEqual(['AMD']);
    expect(tracked().sort()).toEqual(['AAPL', 'AMD', 'EUR/USD']);

    favorites.favorites = [];
    const removed = await service.recalculate('favorito quitado');
    expect(removed.removed).toEqual(['AMD']);
    // AAPL sigue en TRACKED_SYMBOLS aunque se haya desmarcado como favorito.
    expect(tracked().sort()).toEqual(['AAPL', 'EUR/USD']);
  });

  it('un ETF irlandés desmarcado sigue seguido si TRACK_IRISH_ETFS está activo', async () => {
    const { service, favorites, tracked } = setup({ TRACK_IRISH_ETFS: 'true' });
    favorites.favorites = ['CSPX.L'];
    await service.recalculate('arranque', { enqueue: false });

    favorites.favorites = [];
    await service.recalculate('favorito quitado');

    expect(tracked()).toContain('CSPX.L');
  });

  it('sin TRACK_IRISH_ETFS, un irlandés favorito se sigue y al quitarlo deja de seguirse', async () => {
    const { service, favorites, tracked } = setup();
    favorites.favorites = ['CSPX.L'];
    await service.recalculate('arranque', { enqueue: false });
    expect(tracked()).toContain('CSPX.L');

    favorites.favorites = [];
    await service.recalculate('favorito quitado');
    expect(tracked()).not.toContain('CSPX.L');
  });

  it('con twelvedata los irlandeses favoritos no se siguen y se avisa una sola vez', async () => {
    const { service, favorites, tracked, logger } = setup({ MARKET_DATA_PROVIDER: 'twelvedata' });
    favorites.favorites = ['CSPX.L', 'AMD'];

    await service.recalculate('arranque', { enqueue: false });
    await service.recalculate('periódico');
    await service.recalculate('periódico');

    expect(tracked()).toContain('AMD');
    expect(tracked()).not.toContain('CSPX.L');
    const warnings = logger.messages.filter(
      (m) => m.level === 'warn' && m.message.includes('CSPX.L'),
    );
    expect(warnings).toHaveLength(1);
  });

  it('solo se siguen los primeros MAX_FAVORITES (30) favoritos y se avisa', async () => {
    const { service, favorites, instruments, state, logger } = setup();
    favorites.favorites = await addInstruments(instruments, 35);

    await service.recalculate('arranque', { enqueue: false });

    expect(state.favorites).toHaveLength(30);
    expect(logger.text('warn')).toContain('el máximo es 30');
  });
});

describe('TrackingService: jobs al cambiar los seguidos', () => {
  it('un favorito nuevo encola backfill y un sondeo puntual de cotizaciones (staleOnly)', async () => {
    const { service, favorites, queue } = setup();
    await service.recalculate('arranque', { enqueue: false });
    favorites.favorites = ['AMD'];

    await service.recalculate('favorito añadido');

    expect(queue.added).toEqual([
      { name: 'backfill', data: undefined },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
  });

  it('un ETF irlandés nuevo encola además daily-sync de irlandeses, entre el backfill y el sondeo', async () => {
    const { service, favorites, queue } = setup();
    await service.recalculate('arranque', { enqueue: false });
    favorites.favorites = ['CSPX.L'];

    await service.recalculate('favorito añadido');

    expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
    // Solo el ETF nuevo: pedir los demás gastaría peticiones de las 25 diarias de Alpha Vantage.
    expect(queue.added[1]?.data).toEqual({ scope: 'irish', symbols: ['CSPX.L'] });
  });

  it('con irlandeses ya seguidos, un ETF irlandés nuevo pide solo ese, no todos', async () => {
    const { service, favorites, queue } = setup({ TRACKED_SYMBOLS: 'AAPL,CSPX.L,SXR8.DE' });
    await service.recalculate('arranque', { enqueue: false });
    favorites.favorites = ['IWDA.L', 'AMD'];

    await service.recalculate('favorito añadido');

    expect(queue.added.filter((job) => job.name === 'daily-sync')).toEqual([
      { name: 'daily-sync', data: { scope: 'irish', symbols: ['IWDA.L'] } },
    ]);
  });

  /**
   * Un símbolo nuevo, venga de donde venga, pide su cotización enseguida (sondeo puntual tras el
   * backfill, sin esperar al siguiente intervalo). Con la bolsa cerrada `quotes-poll` le da la del
   * último cierre (ver `needsFinalQuotePass`).
   */
  it.each([
    ['un favorito', (parts: ReturnType<typeof setup>) => (parts.favorites.favorites = ['AMD'])],
    [
      'una posición abierta',
      (parts: ReturnType<typeof setup>) => (parts.portfolio.openPositions = ['AMD']),
    ],
    ['una alerta activa', (parts: ReturnType<typeof setup>) => (parts.alerts.symbols = ['AMD'])],
  ])(
    '%s sobre un símbolo nuevo encola backfill y el sondeo puntual de cotizaciones',
    async (_origin, add) => {
      const parts = setup();
      await parts.service.recalculate('arranque', { enqueue: false });
      add(parts);

      const change = await parts.service.recalculate('cambio');

      expect(change.added).toEqual(['AMD']);
      expect(parts.queue.added).toEqual([
        { name: 'backfill', data: undefined },
        { name: 'quotes-poll', data: { staleOnly: true } },
      ]);
    },
  );

  it('al quitar un favorito no se encola nada y sus velas no se tocan', async () => {
    const { service, favorites, queue } = setup();
    favorites.favorites = ['AMD'];
    await service.recalculate('arranque', { enqueue: false });
    favorites.favorites = [];

    const change = await service.recalculate('favorito quitado');

    expect(change.removed).toEqual(['AMD']);
    expect(queue.added).toEqual([]);
  });

  it('el arranque con enqueue:false no encola nada aunque haya favoritos nuevos', async () => {
    const { service, favorites, queue } = setup();
    favorites.favorites = ['AMD', 'KO'];

    await service.recalculate('arranque', { enqueue: false, reschedule: false });

    expect(queue.added).toEqual([]);
    expect(queue.schedulers).toEqual([]);
  });

  it('sin cambios no encola ni reprograma nada (recálculo periódico)', async () => {
    const { service, favorites, queue, redis } = setup();
    favorites.favorites = ['AMD'];
    await service.recalculate('arranque', { enqueue: false });
    const published = redis.sets.length;

    const change = await service.recalculate('periódico');

    expect(change).toEqual({
      added: [],
      removed: [],
      dailyOnlyAdded: [],
      dailyOnlyRemoved: [],
      historyOnlyAdded: [],
      historyOnlyRemoved: [],
      intervalsChanged: false,
    });
    expect(queue.added).toEqual([]);
    expect(queue.schedulers).toEqual([]);
    expect(published).toBeGreaterThan(0);
  });

  it('si Redis falla al encolar, el estado no avanza y el siguiente recálculo lo reintenta', async () => {
    const { service, favorites, queue, state } = setup();
    await service.recalculate('arranque', { enqueue: false });
    favorites.favorites = ['AMD'];
    queue.add = async () => {
      throw new Error('Redis caído');
    };

    await expect(service.recalculate('favorito añadido')).rejects.toThrow('Redis caído');
    expect(state.symbols).not.toContain('AMD');

    const added: string[] = [];
    queue.add = async (name) => {
      added.push(name);
    };
    const retry = await service.recalculate('periódico');

    expect(retry.added).toEqual(['AMD']);
    expect(added).toEqual(['backfill', 'quotes-poll']);
  });

  it('si la BD falla al leer los favoritos, el error se propaga y el estado no cambia', async () => {
    const { service, favorites, state } = setup();
    await service.recalculate('arranque', { enqueue: false });
    const before = [...state.symbols];
    favorites.failWith = new Error('conexión perdida');

    await expect(service.recalculate('periódico')).rejects.toThrow('conexión perdida');

    expect(state.symbols).toEqual(before);
  });

  it('los recálculos simultáneos se ejecutan de uno en uno', async () => {
    const { service, favorites, queue } = setup();
    await service.recalculate('arranque', { enqueue: false });
    favorites.favorites = ['AMD'];

    // Dos avisos a la vez: el segundo ya ve el estado del primero y no vuelve a encolar.
    await Promise.all([service.recalculate('a'), service.recalculate('b')]);

    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
  });
});

describe('TrackingService: intervalos adaptativos', () => {
  it('con mock los intervalos quedan como en la configuración (10 s y 60 s) aunque haya muchos favoritos', async () => {
    const { service, favorites, instruments, state, queue } = setup();
    favorites.favorites = await addInstruments(instruments, 30);

    await service.recalculate('arranque');

    expect(state.quoteIntervalSeconds).toBe(10);
    expect(state.intradayIntervalSeconds).toBe(60);
    expect(queue.schedulers).toEqual([]);
  });

  it('con un proveedor real y pocos seguidos, 900 s y 3600 s', async () => {
    const { service, state, queue } = setup({ MARKET_DATA_PROVIDER: 'live' });

    await service.recalculate('arranque');

    expect(state.quoteIntervalSeconds).toBe(900);
    expect(state.intradayIntervalSeconds).toBe(3600);
    expect(queue.schedulers).toEqual([]);
  });

  it('al añadir favoritos sube el intervalo y reprograma solo el scheduler que cambió, sin tocar los demás', async () => {
    const { service, favorites, instruments, state, queue } = setup({
      MARKET_DATA_PROVIDER: 'live',
      TRACKED_SYMBOLS: 'AAPL,EUR/USD,BTC/USD,MSFT,NVDA,AMZN,GOOGL,META,TSLA,SPY,QQQ,DIA,IWM',
    });
    await service.recalculate('arranque', { enqueue: false, reschedule: false });
    expect(state.quoteIntervalSeconds).toBe(900);

    favorites.favorites = await addInstruments(instruments, 30);
    const change = await service.recalculate('favorito añadido');

    expect(change.intervalsChanged).toBe(true);
    expect(state.quoteIntervalSeconds).toBe(5400);
    expect(state.intradayIntervalSeconds).toBe(3600);
    // Solo cambió el intervalo de cotizaciones: se reprograma ese scheduler, con el nuevo `every`.
    expect(queue.schedulers).toEqual([
      {
        id: 'quotes-poll',
        repeat: { every: 5_400_000 },
        template: { name: 'quotes-poll' },
      },
    ]);
  });

  it('al quitar favoritos el intervalo baja y se reprograma', async () => {
    const { service, favorites, instruments, state, queue } = setup({
      MARKET_DATA_PROVIDER: 'live',
      TRACKED_SYMBOLS: 'AAPL,EUR/USD,BTC/USD,MSFT,NVDA,AMZN,GOOGL,META,TSLA,SPY,QQQ,DIA,IWM',
    });
    favorites.favorites = await addInstruments(instruments, 30);
    await service.recalculate('arranque', { enqueue: false, reschedule: false });
    expect(state.quoteIntervalSeconds).toBe(5400);

    favorites.favorites = [];
    await service.recalculate('favoritos quitados');

    expect(state.quoteIntervalSeconds).toBe(900);
    expect(queue.schedulers.map((s) => [s.id, s.repeat.every])).toEqual([['quotes-poll', 900_000]]);
  });

  it('el valor explícito de QUOTE_POLL_INTERVAL_SECONDS es el mínimo y se sube si no cabe, con registro en el log', async () => {
    const { service, favorites, instruments, state, logger } = setup({
      MARKET_DATA_PROVIDER: 'live',
      QUOTE_POLL_INTERVAL_SECONDS: '1800',
    });

    await service.recalculate('arranque', { enqueue: false, reschedule: false });
    expect(state.quoteIntervalSeconds).toBe(1800);
    expect(logger.text('warn')).not.toContain('se suben');

    favorites.favorites = await addInstruments(instruments, 30);
    await service.recalculate('favoritos añadidos');

    expect(state.quoteIntervalSeconds).toBeGreaterThan(1800);
    expect(logger.text('warn')).toContain('los intervalos mínimos no caben en el presupuesto');
    expect(logger.text('warn')).toContain('cotizaciones 1800 →');
  });

  it('el intradía explícito también es un mínimo', async () => {
    const { service, state } = setup({
      MARKET_DATA_PROVIDER: 'twelvedata',
      INTRADAY_SYNC_INTERVAL_SECONDS: '7200',
    });

    await service.recalculate('arranque', { enqueue: false, reschedule: false });

    expect(state.intradayIntervalSeconds).toBe(7200);
  });

  it('si ni los máximos caben, usa los máximos y registra un error claro', async () => {
    const { service, favorites, instruments, state, logger } = setup({
      MARKET_DATA_PROVIDER: 'live',
      TRACKED_SYMBOLS: Array.from({ length: 80 }, (_, i) => `T${i}`).join(','),
    });
    instruments.seed(Array.from({ length: 80 }, (_, i) => ({ symbol: `T${i}` })));
    favorites.favorites = ['AMD'];

    await service.recalculate('arranque', { enqueue: false, reschedule: false });

    expect(state.quoteIntervalSeconds).toBe(7200);
    expect(state.intradayIntervalSeconds).toBe(21_600);
    const errors = logger.text('error');
    expect(errors).toContain('Ni con los intervalos máximos');
    expect(errors).toContain('budget_exhausted');
  });

  it('respeta TWELVE_DATA_CREDITS_PER_DAY: con un cupo mayor no sube los intervalos', async () => {
    const { service, favorites, instruments, state } = setup({
      MARKET_DATA_PROVIDER: 'live',
      TWELVE_DATA_CREDITS_PER_DAY: '8000',
      TWELVE_DATA_CREDITS_PER_MINUTE: '55',
    });
    favorites.favorites = await addInstruments(instruments, 30);

    await service.recalculate('arranque', { enqueue: false, reschedule: false });

    expect(state.quoteIntervalSeconds).toBe(900);
  });

  it('con twelvedata los ETF irlandeses (también si son favoritos) no cuentan para el presupuesto', async () => {
    const { service, favorites, state } = setup({
      MARKET_DATA_PROVIDER: 'live',
      TRACK_IRISH_ETFS: 'true',
    });
    favorites.favorites = ['CSPX.L', 'AMD'];

    await service.recalculate('arranque', { enqueue: false, reschedule: false });

    expect(state.quoteIntervalSeconds).toBe(900);
  });
});

describe('TrackingService: publicación del intervalo', () => {
  it('publica worker:quote-interval-seconds con EX 120 en cada recálculo', async () => {
    const { service, redis } = setup();

    await service.recalculate('arranque');

    expect(redis.values.get('worker:quote-interval-seconds')).toEqual({ value: '10', ttl: 120 });
  });

  it('publica el nuevo valor cuando el intervalo cambia', async () => {
    const { service, favorites, instruments, redis } = setup({
      MARKET_DATA_PROVIDER: 'live',
      TRACKED_SYMBOLS: 'AAPL,EUR/USD,BTC/USD,MSFT,NVDA,AMZN,GOOGL,META,TSLA,SPY,QQQ,DIA,IWM',
    });
    await service.recalculate('arranque');
    expect(redis.values.get('worker:quote-interval-seconds')?.value).toBe('900');

    favorites.favorites = await addInstruments(instruments, 30);
    await service.recalculate('favoritos añadidos');

    expect(redis.values.get('worker:quote-interval-seconds')).toEqual({ value: '5400', ttl: 120 });
  });

  it('un fallo de Redis al publicar no impide el recálculo', async () => {
    const { service, redis, logger } = setup();
    redis.failWith = new Error('Redis caído');

    await expect(service.recalculate('arranque')).resolves.toBeDefined();
    expect(logger.text('warn')).toContain('No se pudo publicar el intervalo');
  });
});

describe('TrackingService: resumen en el log', () => {
  it('registra seguidos, intervalos y estimación cuando algo cambia', async () => {
    const { service, favorites, logger } = setup({ MARKET_DATA_PROVIDER: 'live' });
    await service.recalculate('arranque', { enqueue: false });
    favorites.favorites = ['AMD'];

    await service.recalculate('favorito añadido');

    const text = logger.text('log');
    expect(text).toContain(
      'Seguimiento (favorito añadido): 3 símbolos seguidos (1 favorito, 0 posiciones abiertas, ' +
        '0 con alerta activa, 0 ETF irlandeses)',
    );
    expect(text).toContain('cambios: +AMD');
    expect(text).toContain('cotizaciones cada 900 s e intradía cada 3600 s');
    expect(text).toMatch(
      /Gasto estimado de Twelve Data: \d+ de 800 créditos al día \(tope del 90 %: 720/,
    );
  });

  it('un recálculo sin cambios no escribe en el log visible', async () => {
    const { service, logger } = setup();
    await service.recalculate('arranque', { enqueue: false });
    logger.messages.length = 0;

    await service.recalculate('periódico');

    expect(logger.text('log')).toBe('');
    expect(logger.text('debug')).toContain('sin cambios');
  });

  it('con el mock no estima créditos', async () => {
    const { service, logger } = setup();

    await service.recalculate('arranque');

    expect(logger.text('log')).not.toContain('créditos');
  });
});

describe('TrackingService: posiciones abiertas y alertas', () => {
  it('las posiciones abiertas y los instrumentos con alerta activa entran en el seguimiento', async () => {
    const { service, portfolio, alerts, tracked, state } = setup();
    portfolio.openPositions = ['MSFT'];
    alerts.symbols = ['NVDA'];

    await service.recalculate('arranque', { enqueue: false });

    expect(tracked().sort()).toEqual(['AAPL', 'EUR/USD', 'MSFT', 'NVDA']);
    expect(state.positions).toEqual(['MSFT']);
    expect(state.alerts).toEqual(['NVDA']);
    expect(state.symbols).toEqual(['AAPL', 'EUR/USD', 'MSFT', 'NVDA']);
  });

  it('un símbolo en varios orígenes se sigue una vez y solo deja de seguirse sin ninguno', async () => {
    const { service, favorites, portfolio, alerts, tracked } = setup();
    favorites.favorites = ['AMD'];
    portfolio.openPositions = ['AMD'];
    alerts.symbols = ['AMD'];
    await service.recalculate('arranque', { enqueue: false });
    expect(tracked().filter((symbol) => symbol === 'AMD')).toHaveLength(1);

    favorites.favorites = [];
    await service.recalculate('favorito quitado');
    expect(tracked()).toContain('AMD');

    portfolio.openPositions = [];
    await service.recalculate('operaciones del portafolio');
    expect(tracked()).toContain('AMD');

    alerts.symbols = [];
    const change = await service.recalculate('alertas');
    expect(change.removed).toEqual(['AMD']);
    expect(tracked()).not.toContain('AMD');
  });

  it('una posición cerrada deja de seguirse sin encolar nada', async () => {
    const { service, portfolio, queue, tracked } = setup();
    portfolio.openPositions = ['MSFT'];
    await service.recalculate('arranque', { enqueue: false });
    expect(tracked()).toContain('MSFT');

    portfolio.openPositions = [];
    const change = await service.recalculate('operaciones del portafolio');

    expect(change.removed).toEqual(['MSFT']);
    expect(tracked()).not.toContain('MSFT');
    expect(queue.added).toEqual([]);
  });

  it('una alerta que se pausa o se borra deja de seguirse; una nueva encola backfill y un sondeo puntual', async () => {
    const { service, alerts, queue, tracked } = setup();
    await service.recalculate('arranque', { enqueue: false });

    alerts.symbols = ['NVDA'];
    await service.recalculate('alertas');
    expect(queue.added).toEqual([
      { name: 'backfill', data: undefined },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
    expect(tracked()).toContain('NVDA');

    alerts.symbols = [];
    await service.recalculate('alertas');
    expect(tracked()).not.toContain('NVDA');
  });

  it('solo se siguen las primeras 30 posiciones abiertas y los primeros 50 instrumentos con alerta, con aviso', async () => {
    const { service, portfolio, alerts, instruments, state, logger } = setup();
    portfolio.openPositions = await addInstruments(instruments, 35, 'POS');
    alerts.symbols = await addInstruments(instruments, 55, 'ALR');

    await service.recalculate('arranque', { enqueue: false });

    expect(state.positions).toHaveLength(30);
    expect(state.alerts).toHaveLength(50);
    const warnings = logger.text('warn');
    expect(warnings).toContain('Hay 35 posiciones abiertas y el máximo es 30');
    expect(warnings).toContain('Hay 55 instrumentos con alerta activa y el máximo es 50');
  });

  it('con twelvedata los ETF irlandeses con posición o alerta no se siguen y se avisa una sola vez', async () => {
    const { service, portfolio, alerts, tracked, logger } = setup({
      MARKET_DATA_PROVIDER: 'twelvedata',
    });
    portfolio.openPositions = ['CSPX.L', 'MSFT'];
    alerts.symbols = ['VUSA.L'];

    await service.recalculate('arranque', { enqueue: false });
    await service.recalculate('periódico');

    expect(tracked()).toContain('MSFT');
    expect(tracked()).not.toContain('CSPX.L');
    expect(tracked()).not.toContain('VUSA.L');
    const warnings = logger.messages.filter((m) => m.level === 'warn');
    expect(warnings.filter((m) => m.message.includes('CSPX.L (posición abierta)'))).toHaveLength(1);
    expect(warnings.filter((m) => m.message.includes('VUSA.L (alerta activa)'))).toHaveLength(1);
  });

  it('si la BD falla al leer las posiciones o las alertas, el error se propaga y el estado no cambia', async () => {
    const { service, portfolio, alerts, state } = setup();
    await service.recalculate('arranque', { enqueue: false });
    const before = [...state.symbols];

    portfolio.failWith = new Error('conexión perdida');
    await expect(service.recalculate('periódico')).rejects.toThrow('conexión perdida');
    portfolio.failWith = undefined;
    alerts.failWith = new Error('conexión perdida');
    await expect(service.recalculate('periódico')).rejects.toThrow('conexión perdida');

    expect(state.symbols).toEqual(before);
  });

  it('el intervalo se adapta al presupuesto también con las posiciones y las alertas', async () => {
    const { service, portfolio, alerts, instruments, state } = setup({
      MARKET_DATA_PROVIDER: 'live',
      TRACKED_SYMBOLS: 'AAPL,EUR/USD,BTC/USD,MSFT,NVDA,AMZN,GOOGL,META,TSLA,SPY,QQQ,DIA,IWM',
    });
    await service.recalculate('arranque', { enqueue: false, reschedule: false });
    expect(state.quoteIntervalSeconds).toBe(900);

    portfolio.openPositions = await addInstruments(instruments, 15, 'POS');
    alerts.symbols = await addInstruments(instruments, 15, 'ALR');
    await service.recalculate('operaciones del portafolio');

    expect(state.quoteIntervalSeconds).toBeGreaterThan(900);
  });
});

describe('TrackingService: pares de divisas solo con vela diaria', () => {
  it('sin operaciones no hace falta ningún par', async () => {
    const { service, state } = setup();

    await service.recalculate('arranque', { enqueue: false });

    expect(state.dailyOnly).toEqual([]);
  });

  it('con operaciones en USD hace falta USD/MXN, que NO es is_tracked ni entra en los seguidos', async () => {
    const { service, portfolio, state, tracked } = setup();
    portfolio.currencies = ['USD'];

    await service.recalculate('arranque', { enqueue: false });

    expect(state.dailyOnly).toEqual(['USD/MXN']);
    expect(state.symbols).not.toContain('USD/MXN');
    expect(tracked()).not.toContain('USD/MXN');
  });

  it('EUR añade EUR/USD y GBX o GBP, GBP/USD; los que ya se siguen del todo no son solo diarios', async () => {
    const { service, portfolio, state, tracked } = setup();
    portfolio.currencies = ['USD', 'EUR', 'GBX'];

    await service.recalculate('arranque', { enqueue: false });

    // EUR/USD ya está en TRACKED_SYMBOLS: se sigue del todo.
    expect(state.dailyOnly).toEqual(['GBP/USD', 'USD/MXN']);
    expect(tracked()).toContain('EUR/USD');
    expect(tracked()).not.toContain('GBP/USD');
  });

  it('un par nuevo encola backfill al momento, sin sondeo de cotizaciones', async () => {
    const { service, portfolio, queue } = setup();
    await service.recalculate('arranque', { enqueue: false });

    portfolio.currencies = ['USD'];
    const change = await service.recalculate('operaciones del portafolio');

    expect(change.dailyOnlyAdded).toEqual(['USD/MXN']);
    expect(change.added).toEqual([]);
    expect(queue.added).toEqual([{ name: 'backfill', data: undefined }]);
  });

  it('si no hay pares nuevos, un recálculo no encola nada', async () => {
    const { service, portfolio, queue } = setup();
    portfolio.currencies = ['USD'];
    await service.recalculate('arranque', { enqueue: false });

    const change = await service.recalculate('periódico');

    expect(change.dailyOnlyAdded).toEqual([]);
    expect(queue.added).toEqual([]);
  });

  it('al borrar las operaciones el par deja de cargarse (no se encola nada)', async () => {
    const { service, portfolio, queue, state } = setup();
    portfolio.currencies = ['USD'];
    await service.recalculate('arranque', { enqueue: false });

    portfolio.currencies = [];
    const change = await service.recalculate('operaciones del portafolio');

    expect(change.dailyOnlyRemoved).toEqual(['USD/MXN']);
    expect(state.dailyOnly).toEqual([]);
    expect(queue.added).toEqual([]);
  });

  it('un par que pasa de favorito a solo diario se desmarca de is_tracked', async () => {
    const { service, favorites, portfolio, state, tracked } = setup();
    favorites.favorites = ['USD/MXN'];
    portfolio.currencies = ['USD'];
    await service.recalculate('arranque', { enqueue: false });
    expect(tracked()).toContain('USD/MXN');
    expect(state.dailyOnly).toEqual([]);

    favorites.favorites = [];
    const change = await service.recalculate('favorito quitado');

    expect(change.removed).toEqual(['USD/MXN']);
    expect(change.dailyOnlyAdded).toEqual(['USD/MXN']);
    expect(tracked()).not.toContain('USD/MXN');
    expect(state.dailyOnly).toEqual(['USD/MXN']);
  });

  it('un par que no está en el catálogo se avisa una sola vez y no entra', async () => {
    const { service, portfolio, instruments, state, logger } = setup();
    instruments.rows.delete('USD/MXN');
    portfolio.currencies = ['USD'];

    await service.recalculate('arranque', { enqueue: false });
    await service.recalculate('periódico');

    expect(state.dailyOnly).toEqual([]);
    const warnings = logger.messages.filter(
      (m) => m.level === 'warn' && m.message.includes('USD/MXN'),
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('no están en el catálogo');
  });

  it('con un proveedor real cada par cuenta 1 crédito al día, sin gastar en sondeos', async () => {
    const withoutPairs = setup({ MARKET_DATA_PROVIDER: 'live' });
    await withoutPairs.service.recalculate('arranque', { enqueue: false });
    const base = /diarias (\d+)/.exec(withoutPairs.logger.text('log'));

    const { service, portfolio, logger } = setup({ MARKET_DATA_PROVIDER: 'live' });
    portfolio.currencies = ['USD', 'GBP'];
    await service.recalculate('arranque', { enqueue: false });

    const text = logger.text('log');
    const withPairs = /créditos al día .*diarias (\d+) \(2 de pares de divisas\)/.exec(text);
    expect(Number(withPairs?.[1])).toBe(Number(base?.[1]) + 2);
    expect(text).toContain('pares de divisas solo con vela diaria: GBP/USD, USD/MXN');
  });
});

describe('TrackingService: histórico de operaciones pasadas', () => {
  it('un instrumento con operaciones y la posición cerrada se carga solo con histórico: ni se sigue ni es is_tracked', async () => {
    const { service, portfolio, state, tracked } = setup();
    portfolio.transactionSymbols = ['KO'];

    const change = await service.recalculate('arranque', { enqueue: false });

    expect(change.historyOnlyAdded).toEqual(['KO']);
    expect(state.historyOnly).toEqual(['KO']);
    expect(state.symbols).not.toContain('KO');
    expect(tracked()).not.toContain('KO');
  });

  it('al aparecer uno nuevo encola backfill al momento, sin cotizaciones ni daily-sync', async () => {
    const { service, portfolio, queue } = setup();
    await service.recalculate('arranque', { enqueue: false });

    portfolio.transactionSymbols = ['KO'];
    const change = await service.recalculate('operaciones del portafolio');

    expect(change.historyOnlyAdded).toEqual(['KO']);
    expect(change.added).toEqual([]);
    expect(queue.added).toEqual([{ name: 'backfill', data: undefined }]);
  });

  it('no se repite en cada recálculo: sin cambios no se encola nada', async () => {
    const { service, portfolio, queue } = setup();
    portfolio.transactionSymbols = ['KO'];
    await service.recalculate('operaciones del portafolio');
    expect(queue.added).toHaveLength(1);

    for (const reason of ['periódico', 'periódico', 'reconexión']) {
      const change = await service.recalculate(reason);
      expect(change.historyOnlyAdded).toEqual([]);
    }

    expect(queue.added).toHaveLength(1);
  });

  it('una posición abierta se sigue como siempre y no entra en el histórico, aunque no cambie', async () => {
    const { service, portfolio, queue, state, tracked } = setup();
    portfolio.openPositions = ['MSFT'];
    portfolio.transactionSymbols = ['MSFT'];
    await service.recalculate('arranque', { enqueue: false });
    expect(state.historyOnly).toEqual([]);
    expect(tracked()).toContain('MSFT');

    const change = await service.recalculate('periódico');

    expect(change).toMatchObject({ added: [], removed: [], historyOnlyAdded: [] });
    expect(state.historyOnly).toEqual([]);
    expect(queue.added).toEqual([]);
  });

  it('un seguido de la configuración con la posición cerrada tampoco es solo histórico', async () => {
    const { service, portfolio, state } = setup();
    portfolio.transactionSymbols = ['AAPL'];

    await service.recalculate('arranque', { enqueue: false });

    expect(state.symbols).toContain('AAPL');
    expect(state.historyOnly).toEqual([]);
  });

  it('al vender una posición deja de seguirse y pasa a solo histórico; al volver a comprarla, al revés', async () => {
    const { service, portfolio, queue, state, tracked } = setup();
    portfolio.openPositions = ['MSFT'];
    portfolio.transactionSymbols = ['MSFT'];
    await service.recalculate('arranque', { enqueue: false });

    portfolio.openPositions = [];
    const sold = await service.recalculate('operaciones del portafolio');

    expect(sold).toMatchObject({ removed: ['MSFT'], historyOnlyAdded: ['MSFT'] });
    expect(state.historyOnly).toEqual(['MSFT']);
    expect(tracked()).not.toContain('MSFT');
    // El backfill encolado no gasta nada: el instrumento ya tiene velas de cuando se seguía.
    expect(queue.added).toEqual([{ name: 'backfill', data: undefined }]);

    portfolio.openPositions = ['MSFT'];
    const bought = await service.recalculate('operaciones del portafolio');

    expect(bought).toMatchObject({ added: ['MSFT'], historyOnlyRemoved: ['MSFT'] });
    expect(state.historyOnly).toEqual([]);
    expect(tracked()).toContain('MSFT');
  });

  it('al borrar las operaciones deja de ser solo histórico y no se encola nada', async () => {
    const { service, portfolio, queue, state } = setup();
    portfolio.transactionSymbols = ['KO'];
    await service.recalculate('arranque', { enqueue: false });

    portfolio.transactionSymbols = [];
    const change = await service.recalculate('operaciones del portafolio');

    expect(change.historyOnlyRemoved).toEqual(['KO']);
    expect(state.historyOnly).toEqual([]);
    expect(queue.added).toEqual([]);
  });

  it('un par de divisas solo diario con operaciones no se duplica en el histórico', async () => {
    const { service, portfolio, state } = setup();
    portfolio.currencies = ['USD'];
    portfolio.transactionSymbols = ['USD/MXN', 'KO'];

    await service.recalculate('arranque', { enqueue: false });

    expect(state.dailyOnly).toEqual(['USD/MXN']);
    expect(state.historyOnly).toEqual(['KO']);
  });

  it('un instrumento repetido o fuera del catálogo activo no entra dos veces', async () => {
    const { service, portfolio, state } = setup();
    portfolio.transactionSymbols = ['KO', 'KO', 'DIS'];

    await service.recalculate('arranque', { enqueue: false });

    expect(state.historyOnly).toEqual(['KO', 'DIS']);
  });

  it('con twelvedata un ETF irlandés con operaciones pasadas no se carga y se avisa una sola vez', async () => {
    const irish = IRISH_ETFS[0]!.instrument.symbol;
    const { service, portfolio, state, logger } = setup({ MARKET_DATA_PROVIDER: 'twelvedata' });
    portfolio.transactionSymbols = [irish, 'KO'];

    await service.recalculate('arranque', { enqueue: false });
    await service.recalculate('periódico');

    expect(state.historyOnly).toEqual(['KO']);
    const warnings = logger.messages.filter((m) => m.level === 'warn' && m.message.includes(irish));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('operaciones pasadas');
  });

  it('con el mock (o live) un ETF irlandés con operaciones pasadas sí se carga', async () => {
    const irish = IRISH_ETFS[0]!.instrument.symbol;
    const { service, portfolio, state } = setup();
    portfolio.transactionSymbols = [irish];

    await service.recalculate('arranque', { enqueue: false });

    expect(state.historyOnly).toEqual([irish]);
  });

  it('es una carga única: no suma a los créditos diarios del presupuesto', async () => {
    const without = setup({ MARKET_DATA_PROVIDER: 'live' });
    await without.service.recalculate('arranque', { enqueue: false });
    const base = /créditos al día .*diarias (\d+)/.exec(without.logger.text('log'));

    const { service, portfolio, logger, state } = setup({ MARKET_DATA_PROVIDER: 'live' });
    portfolio.transactionSymbols = ['KO', 'DIS', 'JPM'];
    await service.recalculate('arranque', { enqueue: false });

    expect(state.historyOnly).toEqual(['KO', 'DIS', 'JPM']);
    const text = logger.text('log');
    expect(/créditos al día .*diarias (\d+)/.exec(text)?.[1]).toBe(base?.[1]);
  });

  it('el resumen del log lo cuenta y no repite el aviso cuando no hay cambios', async () => {
    const { service, portfolio, logger } = setup();
    portfolio.transactionSymbols = ['KO'];

    await service.recalculate('arranque', { enqueue: false });
    await service.recalculate('periódico');

    const lines = logger.messages.filter((m) => m.level === 'log').map((m) => m.message);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('histórico diario de operaciones pasadas (una sola carga): KO');
  });

  it('si Redis falla al encolar, el estado no avanza y el siguiente recálculo lo reintenta', async () => {
    const { service, portfolio, queue, state } = setup();
    portfolio.transactionSymbols = ['KO'];
    const add = queue.add.bind(queue);
    let failing = true;
    queue.add = async (...args) => {
      if (failing) throw new Error('Redis caído');
      return add(...args);
    };

    await expect(service.recalculate('operaciones del portafolio')).rejects.toThrow('Redis caído');
    expect(state.historyOnly).toEqual([]);

    failing = false;
    await service.recalculate('periódico');

    expect(state.historyOnly).toEqual(['KO']);
    expect(queue.added).toEqual([{ name: 'backfill', data: undefined }]);
  });

  it('si la BD falla al leer las operaciones, el error se propaga y el estado no cambia', async () => {
    const { service, portfolio, state } = setup();
    portfolio.transactionSymbols = ['KO'];
    portfolio.failWith = new Error('BD caída');

    await expect(service.recalculate('arranque')).rejects.toThrow('BD caída');

    expect(state.historyOnly).toEqual([]);
  });
});

describe('TrackingService: resumen con los orígenes', () => {
  it('cuenta cada origen con el singular y el plural correctos', async () => {
    const { service, favorites, portfolio, alerts, logger } = setup();
    favorites.favorites = ['AMD'];
    portfolio.openPositions = ['MSFT', 'KO'];
    alerts.symbols = ['NVDA'];

    await service.recalculate('arranque');

    expect(logger.text('log')).toContain(
      'Seguimiento (arranque): 6 símbolos seguidos (1 favorito, 2 posiciones abiertas, 1 con alerta activa, 0 ETF irlandeses)',
    );
  });

  it('con un solo seguido dice "1 símbolo seguido"', async () => {
    const { service, logger } = setup({ TRACKED_SYMBOLS: 'AAPL' });

    await service.recalculate('arranque');

    expect(logger.text('log')).toContain('1 símbolo seguido (0 favoritos');
  });
});
