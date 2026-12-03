import { IRISH_ETFS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import {
  FakeFavoriteStore,
  FakeInstrumentStore,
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
  'AMD',
  'KO',
  'DIS',
  'JPM',
  'XOM',
  'NFLX',
  ...IRISH_ETFS.map((entry) => entry.instrument.symbol),
];

function setup(env: Record<string, string> = {}) {
  const config = parseWorkerConfig({ ...baseEnv, ...env });
  const favorites = new FakeFavoriteStore();
  const instruments = new FakeInstrumentStore();
  instruments.seed(
    CATALOG.map((symbol) => ({
      symbol,
      type: symbol === 'EUR/USD' ? ('forex' as const) : ('stock' as const),
    })),
  );
  const queue = new FakeQueue();
  const redis = new FakeSetRedis();
  const state = new TrackingState(config);
  const service = new TrackingService(config, state, favorites, instruments, queue, redis);
  const logger = recordingLogger();
  service.logger = logger;
  service.env = { TWELVE_DATA_API_KEY: 'x', ...env };
  const tracked = () =>
    [...instruments.rows.values()].filter((row) => row.isTracked).map((row) => row.symbol);
  return { service, config, favorites, instruments, queue, redis, state, logger, tracked };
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
    expect(queue.added[1]?.data).toEqual({ scope: 'irish' });
  });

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

    expect(change).toEqual({ added: [], removed: [], intervalsChanged: false });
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
      'Seguimiento (favorito añadido): 3 símbolos seguidos (1 favoritos, 0 ETF irlandeses)',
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
