import { IRISH_ETFS } from '@invertir/market-data';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import {
  IN_SESSION,
  createWorld,
  marketError,
  seedDailyHistory,
} from '../../../test/helpers/world';
import { gapLimit } from '../daily-gap';
import { DailySyncHandler } from './daily-sync.handler';

const TRACKED = ['AAPL', 'EUR/USD', 'BTC/USD', 'CSPX.L', 'SXR8.DE'];

async function setup(tracked: string[] = TRACKED) {
  // `maxCandles`: la recarga por split pide 5000 velas y el mock tardaría en generarlas.
  const world = await createWorld(tracked, IN_SESSION, { maxCandles: 60 });
  const handler = new DailySyncHandler({
    ...world.context,
    provider: world.provider,
    instruments: world.instruments,
    candles: world.candles,
    sink: world.sink,
    getDailyOnlySymbols: world.getDailyOnlySymbols,
    marker: world.marker,
    dataKind: 'mock',
  });
  return { world, handler };
}

describe('DailySyncHandler', () => {
  it('markets: velas 1d recientes (limit 10) de acciones, divisas y cripto; sin irlandeses ni cotizaciones', async () => {
    const { world, handler } = await setup();

    const summary = await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toEqual([
      { symbol: 'AAPL', interval: '1d', opts: { limit: 10 } },
      { symbol: 'EUR/USD', interval: '1d', opts: { limit: 10 } },
      { symbol: 'BTC/USD', interval: '1d', opts: { limit: 10 } },
    ]);
    expect(world.provider.calls.getQuotes).toEqual([]);
    expect(summary).toMatchObject({ symbols: 3, failures: 0 });
    expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0);
    expect(world.candles.count('1d', 'CSPX.L')).toBe(0);
  });

  it('sin ámbito se comporta como markets', async () => {
    const { world, handler } = await setup(['AAPL', 'CSPX.L']);

    await handler.run({});

    expect(world.provider.calls.getCandles.map((c) => c.symbol)).toEqual(['AAPL']);
  });

  it('irish: pide la cotización de los ETF irlandeses y luego sus velas 1d (limit 10)', async () => {
    const { world, handler } = await setup();

    const summary = await handler.run({ scope: 'irish' });

    expect(world.provider.calls.getQuotes).toEqual([['CSPX.L', 'SXR8.DE']]);
    expect(world.provider.calls.getCandles).toEqual([
      { symbol: 'CSPX.L', interval: '1d', opts: { limit: 10 } },
      { symbol: 'SXR8.DE', interval: '1d', opts: { limit: 10 } },
    ]);
    // Las cotizaciones van al sink (Redis, pub/sub y quotes_latest), como en quotes-poll.
    expect(world.sink.symbols).toEqual(['CSPX.L', 'SXR8.DE']);
    expect(summary).toMatchObject({ symbols: 2, failures: 0 });
    expect(world.candles.count('1d', 'SXR8.DE')).toBeGreaterThan(0);
    expect(world.candles.count('1d', 'AAPL')).toBe(0);
  });

  it('irish: nunca pide velas de 1 minuto', async () => {
    const { world, handler } = await setup();

    await handler.run({ scope: 'irish' });

    expect(world.provider.calls.getCandles.every((c) => c.interval === '1d')).toBe(true);
  });

  it('irish: sin ETF irlandeses seguidos no llama al proveedor', async () => {
    const { world, handler } = await setup(['AAPL']);

    const summary = await handler.run({ scope: 'irish' });

    expect(world.provider.calls.getQuotes).toEqual([]);
    expect(world.provider.calls.getCandles).toEqual([]);
    expect(summary.symbols).toBe(0);
  });

  it('irish: si falla la cotización pero las velas salen bien, el job termina y avisa', async () => {
    const { world, handler } = await setup(['CSPX.L']);
    world.provider.quotesError = marketError('network');

    const summary = await handler.run({ scope: 'irish' });

    expect(summary.failures).toBe(1);
    expect(world.candles.count('1d', 'CSPX.L')).toBeGreaterThan(0);
    expect(world.sink.written).toEqual([]);
    expect(world.logger.text('warn')).toContain('cotizaciones falló');
  });

  it('irish: si Alpha Vantage agota su cupo diario (budget_exhausted) para en el acto sin reintentos', async () => {
    const { world, handler } = await setup(['CSPX.L', 'SXR8.DE']);
    world.provider.quotesError = marketError('budget_exhausted');

    await expect(handler.run({ scope: 'irish' })).rejects.toBeInstanceOf(UnrecoverableError);
    expect(world.provider.calls.getCandles).toEqual([]);
  });

  it('irish: usa todos los ETF de la lista curada cuando se siguen todos', async () => {
    const symbols = IRISH_ETFS.map((entry) => entry.instrument.symbol);
    const { world, handler } = await setup(symbols);

    await handler.run({ scope: 'irish' });

    expect(world.provider.calls.getQuotes).toEqual([symbols]);
    expect(world.provider.calls.getCandles).toHaveLength(symbols.length);
  });

  it('markets: si todos los símbolos fallan con plan, el job falla sin reintentos', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.provider.candleErrors.set('AAPL', marketError('plan'));

    await expect(handler.run({ scope: 'markets' })).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('markets: el fallo de un símbolo no tumba el job si otros salieron bien', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD']);
    world.provider.candleErrors.set('EUR/USD', marketError('rate_limit'));

    const summary = await handler.run({ scope: 'markets' });

    expect(summary).toMatchObject({ symbols: 2, failures: 1 });
    expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0);
  });
  it('markets: también pide la vela diaria de los pares solo diarios, sin repetir los que ya se siguen', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD']);
    world.dailyOnly.push('USD/MXN', 'EUR/USD');

    const summary = await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toEqual([
      { symbol: 'AAPL', interval: '1d', opts: { limit: 10 } },
      { symbol: 'EUR/USD', interval: '1d', opts: { limit: 10 } },
      { symbol: 'USD/MXN', interval: '1d', opts: { limit: 10 } },
    ]);
    expect(summary).toMatchObject({ symbols: 3, failures: 0 });
    expect(world.instruments.rows.get('USD/MXN')?.isTracked).toBe(false);
  });

  it('markets: con solo pares diarios y nada seguido, igualmente los sincroniza', async () => {
    const { world, handler } = await setup([]);
    world.dailyOnly.push('USD/MXN');

    const summary = await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles.map((call) => call.symbol)).toEqual(['USD/MXN']);
    expect(summary.symbols).toBe(1);
  });

  it('irish: no incluye los pares solo diarios', async () => {
    const { world, handler } = await setup(['CSPX.L']);
    world.dailyOnly.push('USD/MXN');

    await handler.run({ scope: 'irish' });

    expect(world.provider.calls.getCandles.map((call) => call.symbol)).toEqual(['CSPX.L']);
  });
});

/** Tras un split el proveedor da las velas ajustadas; lo guardado sigue en la escala vieja. */
describe('DailySyncHandler: recarga por split', () => {
  /** Guarda el histórico del proveedor multiplicado por `factor` (la escala antigua). */
  async function seedOldScale(
    world: Awaited<ReturnType<typeof setup>>['world'],
    symbol: string,
    factor: number,
    keep = 50,
  ) {
    const history = await world.provider.getCandles(symbol, '1d', { limit: keep });
    await world.candles.upsert(
      '1d',
      world.instruments.idOf(symbol),
      history.map((c) => ({
        ...c,
        open: c.open * factor,
        high: c.high * factor,
        low: c.low * factor,
        close: c.close * factor,
      })),
    );
    world.provider.calls.getCandles.length = 0;
    return history;
  }

  const storedClose = (
    world: Awaited<ReturnType<typeof setup>>['world'],
    symbol: string,
    time: number,
  ) => world.candles.candles['1d'].get(world.instruments.idOf(symbol))?.get(time)?.close;

  it('si los cierres guardados valen 4 veces los nuevos en todas las sesiones, recarga el histórico completo y lo deja en el log', async () => {
    const { world, handler } = await setup(['AAPL']);
    const history = await seedOldScale(world, 'AAPL', 4);

    const summary = await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toEqual([
      { symbol: 'AAPL', interval: '1d', opts: { limit: 10 } },
      { symbol: 'AAPL', interval: '1d', opts: { limit: 5000 } },
    ]);
    // Lo guardado, incluidas las velas ANTERIORES a las 10 últimas, vuelve a la escala nueva.
    const oldest = history[0];
    expect(oldest).toBeDefined();
    expect(storedClose(world, 'AAPL', oldest?.time ?? 0)).toBeCloseTo(oldest?.close ?? 0, 6);
    expect(summary.failures).toBe(0);
    const warnings = world.logger.text('warn');
    expect(warnings).toContain('AAPL parece haber tenido un split');
    expect(warnings).toContain('valen 4 veces las nuevas');
    expect(world.logger.text('log')).toContain('histórico diario de AAPL recargado');
  });

  it('también detecta un split inverso (lo guardado vale la décima parte)', async () => {
    const { world, handler } = await setup(['AAPL']);
    await seedOldScale(world, 'AAPL', 0.1);

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles.map((call) => call.opts?.limit)).toEqual([10, 5000]);
    expect(world.logger.text('warn')).toContain('valen 0.1 veces las nuevas');
  });

  it('un movimiento fuerte normal (el precio se dispara, pero las velas guardadas no cambian) no recarga', async () => {
    const { world, handler } = await setup(['AAPL']);
    // Lo guardado coincide con lo que da el proveedor: el cociente es 1 en todas las sesiones.
    await seedOldScale(world, 'AAPL', 1);

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toEqual([
      { symbol: 'AAPL', interval: '1d', opts: { limit: 10 } },
    ]);
    expect(world.logger.text('warn')).not.toContain('split');
  });

  it('un cambio de cociente que no es uniforme (datos revisados) no recarga', async () => {
    const { world, handler } = await setup(['AAPL']);
    const history = await seedOldScale(world, 'AAPL', 4);
    // Una sesión intermedia con otra escala: ya no es "el mismo cociente en todas".
    const odd = history[history.length - 4];
    await world.candles.upsert('1d', world.instruments.idOf('AAPL'), [
      { ...(odd as (typeof history)[number]), close: (odd?.close ?? 1) * 2 },
    ]);
    world.provider.calls.getCandles.length = 0;

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toHaveLength(1);
  });

  it('con menos de 3 sesiones que coincidan no concluye nada', async () => {
    const { world, handler } = await setup(['AAPL']);
    const history = await world.provider.getCandles('AAPL', '1d', { limit: 10 });
    // Solo 2 de las 9 sesiones comparables están guardadas, en otra escala.
    await world.candles.upsert(
      '1d',
      world.instruments.idOf('AAPL'),
      history.slice(5, 7).map((c) => ({ ...c, close: c.close * 4 })),
    );
    world.provider.calls.getCandles.length = 0;

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toHaveLength(1);
  });

  it('no compara la última sesión, que puede ser provisional', async () => {
    const { world, handler } = await setup(['AAPL']);
    const history = await seedOldScale(world, 'AAPL', 1);
    // Solo la última sesión guardada difiere muchísimo (vela provisional): no es un split.
    const last = history[history.length - 1];
    await world.candles.upsert('1d', world.instruments.idOf('AAPL'), [
      { ...(last as (typeof history)[number]), close: (last?.close ?? 1) * 4 },
    ]);
    world.provider.calls.getCandles.length = 0;

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toHaveLength(1);
  });

  it('sin velas guardadas (símbolo nuevo) no recarga', async () => {
    const { world, handler } = await setup(['AAPL']);

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toHaveLength(1);
  });

  it('los ETF irlandeses (Alpha Vantage no ajusta) nunca se recargan', async () => {
    const { world, handler } = await setup(['CSPX.L']);
    await seedOldScale(world, 'CSPX.L', 4);

    await handler.run({ scope: 'irish' });

    expect(world.provider.calls.getCandles.map((call) => call.opts?.limit)).toEqual([10]);
  });

  it.each(['EUR/USD', 'BTC/USD'])(
    'las divisas y la cripto (%s) no pueden tener split: no se recargan',
    async (symbol) => {
      const { world, handler } = await setup([symbol]);
      await seedOldScale(world, symbol, 4);

      await handler.run({ scope: 'markets' });

      expect(world.provider.calls.getCandles.map((call) => call.opts?.limit)).toEqual([10]);
    },
  );

  it('si la recarga falla no se escribe nada, ni siquiera las 10 nuevas: el desajuste se vuelve a detectar', async () => {
    const { world, handler } = await setup(['AAPL']);
    const history = await seedOldScale(world, 'AAPL', 4);
    const failOnReload = world.provider.getCandles.bind(world.provider);
    world.provider.getCandles = async (symbol, interval, opts) => {
      if (opts?.limit === 5000) throw marketError('network');
      return failOnReload(symbol, interval, opts);
    };

    await expect(handler.run({ scope: 'markets' })).rejects.toThrow(/network/);

    const last = history[history.length - 1];
    expect(storedClose(world, 'AAPL', last?.time ?? 0)).toBeCloseTo((last?.close ?? 0) * 4, 6);

    // Cuando el proveedor se recupera, el siguiente daily-sync lo detecta y lo arregla.
    world.provider.getCandles = failOnReload;
    await handler.run({ scope: 'markets' });
    expect(storedClose(world, 'AAPL', last?.time ?? 0)).toBeCloseTo(last?.close ?? 0, 6);
  });

  it('una recarga que devuelve menos velas que las 10 pedidas se trata como fallo y no escribe', async () => {
    const { world, handler } = await setup(['AAPL']);
    const history = await seedOldScale(world, 'AAPL', 4);
    const original = world.provider.getCandles.bind(world.provider);
    world.provider.getCandles = async (symbol, interval, opts) =>
      opts?.limit === 5000 ? [] : original(symbol, interval, opts);

    await expect(handler.run({ scope: 'markets' })).rejects.toThrow(/solo 0 velas/);

    const last = history[history.length - 1];
    expect(storedClose(world, 'AAPL', last?.time ?? 0)).toBeCloseTo((last?.close ?? 0) * 4, 6);
  });
});

/** La ventana de 10 sesiones no cubre un hueco largo: sin esto quedaría un tramo sin velas en medio. */
describe('DailySyncHandler: hueco en las velas diarias', () => {
  const lastDaily = (world: Awaited<ReturnType<typeof setup>>['world'], symbol: string) =>
    new Date((world.candles.lastTime('1d', symbol) ?? 0) * 1000);

  it('si la última vela guardada es anterior a la ventana de 10 (más de 7 días), pide también las que faltan y no deja huecos', async () => {
    const { world, handler } = await setup(['AAPL']);
    await seedDailyHistory(world, 'AAPL', { daysAgo: 40, count: 30 });
    const last = lastDaily(world, 'AAPL');

    const summary = await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles.map((call) => call.opts?.limit)).toEqual([
      10,
      gapLimit(last, IN_SESSION),
    ]);
    expect(summary.failures).toBe(0);
    expect(world.logger.text('warn')).toContain('a las velas diarias de AAPL les falta un tramo');
    const latest = await world.provider.getCandles('AAPL', '1d', { limit: 60 });
    const stored = world.candles.candles['1d'].get(world.instruments.idOf('AAPL'));
    for (const candle of latest.filter((c) => c.time >= last.getTime() / 1000)) {
      expect(stored?.has(candle.time)).toBe(true);
    }
  });

  it('con un histórico al día solo pide la ventana de 10, sin peticiones de más', async () => {
    const { world, handler } = await setup(['AAPL', 'BTC/USD']);
    await seedDailyHistory(world, 'AAPL', { daysAgo: 3, count: 30 });
    await seedDailyHistory(world, 'BTC/USD', { daysAgo: 1, count: 30 });

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles.map((call) => call.opts?.limit)).toEqual([10, 10]);
    expect(world.logger.text('warn')).toBe('');
  });

  it('si además hubo un split durante el hueco, recarga el histórico completo', async () => {
    const { world, handler } = await setup(['AAPL']);
    await seedDailyHistory(world, 'AAPL', { daysAgo: 40, count: 30, factor: 4 });
    const last = lastDaily(world, 'AAPL');

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles.map((call) => call.opts?.limit)).toEqual([
      10,
      gapLimit(last, IN_SESSION),
      5000,
    ]);
    expect(world.logger.text('warn')).toContain('split durante el hueco');
  });

  it('un ETF irlandés atrasado también se repara en el daily-sync de irlandeses', async () => {
    const { world, handler } = await setup(['CSPX.L']);
    await seedDailyHistory(world, 'CSPX.L', { daysAgo: 30, count: 20 });
    const last = lastDaily(world, 'CSPX.L');

    await handler.run({ scope: 'irish' });

    expect(
      world.provider.calls.getCandles
        .filter((call) => call.symbol === 'CSPX.L')
        .map((c) => c.opts?.limit),
    ).toEqual([10, gapLimit(last, IN_SESSION)]);
  });

  it('un par solo diario atrasado se repara con el mismo criterio', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.dailyOnly.push('USD/MXN');
    await seedDailyHistory(world, 'USD/MXN', { daysAgo: 30, count: 20 });
    await seedDailyHistory(world, 'AAPL', { daysAgo: 1, count: 20 });
    const last = lastDaily(world, 'USD/MXN');

    await handler.run({ scope: 'markets' });

    expect(
      world.provider.calls.getCandles
        .filter((call) => call.symbol === 'USD/MXN')
        .map((c) => c.opts?.limit),
    ).toEqual([10, gapLimit(last, IN_SESSION)]);
  });

  it('un símbolo sin velas guardadas (aún sin backfill) no cuenta como hueco', async () => {
    const { world, handler } = await setup(['AAPL']);

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles.map((call) => call.opts?.limit)).toEqual([10]);
  });
});

/**
 * La marca de «terminó bien» que usa el arranque para recuperar un `daily-sync` perdido: solo se
 * anota si el job no lanzó, no lo cortó el apagado y no falló por causas transitorias la mitad o más.
 */
describe('DailySyncHandler: marca de terminado', () => {
  const FIVE = ['AAPL', 'MSFT', 'KO', 'EUR/USD', 'BTC/USD'];

  it('markets: al terminar bien anota ámbito, tipo de datos y hora', async () => {
    const { world, handler } = await setup(FIVE);

    await handler.run({ scope: 'markets' });

    expect(world.marker.recorded).toEqual([{ scope: 'markets', kind: 'mock', at: IN_SESSION }]);
  });

  it('irish: también anota su marca (con su propio ámbito)', async () => {
    const { world, handler } = await setup(['CSPX.L', 'SXR8.DE']);

    await handler.run({ scope: 'irish' });

    expect(world.marker.recorded).toEqual([{ scope: 'irish', kind: 'mock', at: IN_SESSION }]);
  });

  it('anota el tipo de datos con el que corre el worker', async () => {
    const world = await createWorld(['AAPL', 'MSFT'], IN_SESSION, { maxCandles: 60 });
    const handler = new DailySyncHandler({
      ...world.context,
      provider: world.provider,
      instruments: world.instruments,
      candles: world.candles,
      sink: world.sink,
      getDailyOnlySymbols: world.getDailyOnlySymbols,
      marker: world.marker,
      dataKind: 'real',
    });

    await handler.run({ scope: 'markets' });

    expect(world.marker.recorded.map((mark) => mark.kind)).toEqual(['real']);
  });

  it('la hora anotada es la del final del job, no la del encargo', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    const later = new Date(IN_SESSION.getTime() + 90_000);
    const original = world.candles.upsert.bind(world.candles);
    world.candles.upsert = async (...args) => {
      world.setNow(later);
      return original(...args);
    };

    await handler.run({ scope: 'markets' });

    expect(world.marker.recorded.map((mark) => mark.at)).toEqual([later]);
  });

  it('fallo total (todos los símbolos): el job lanza y no anota nada', async () => {
    const { world, handler } = await setup(FIVE);
    for (const symbol of FIVE) world.provider.candleErrors.set(symbol, marketError('network'));

    await expect(handler.run({ scope: 'markets' })).rejects.toThrow();

    expect(world.marker.recorded).toEqual([]);
  });

  it('el cupo agotado (budget_exhausted) para el job y no anota nada', async () => {
    const { world, handler } = await setup(FIVE);
    world.provider.candleErrors.set('MSFT', marketError('budget_exhausted'));

    await expect(handler.run({ scope: 'markets' })).rejects.toBeInstanceOf(UnrecoverableError);

    expect(world.marker.recorded).toEqual([]);
  });

  it('fallo parcial pequeño (1 de 5 por causa transitoria): se da por hecho, para no repetirlo en cada reinicio', async () => {
    const { world, handler } = await setup(FIVE);
    world.provider.candleErrors.set('KO', marketError('network'));

    await handler.run({ scope: 'markets' });

    expect(world.marker.recorded).toHaveLength(1);
  });

  it('fallo parcial grande (3 de 5 por causas transitorias): no se da por hecho y avisa', async () => {
    const { world, handler } = await setup(FIVE);
    for (const symbol of ['AAPL', 'MSFT', 'KO'])
      world.provider.candleErrors.set(symbol, marketError('rate_limit'));

    const summary = await handler.run({ scope: 'markets' });

    expect(summary.failures).toBe(3);
    expect(world.marker.recorded).toEqual([]);
    expect(world.logger.text('warn')).toContain('se reintentará al arrancar');
  });

  it('justo la mitad fallando por causas transitorias tampoco se da por hecho', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT', 'KO', 'EUR/USD']);
    world.provider.candleErrors.set('AAPL', marketError('network'));
    world.provider.candleErrors.set('MSFT', marketError('network'));

    await handler.run({ scope: 'markets' });

    expect(world.marker.recorded).toEqual([]);
  });

  it('los fallos propios del símbolo (no existe, fuera del plan) no impiden la marca aunque sean casi todos', async () => {
    const { world, handler } = await setup(FIVE);
    world.provider.candleErrors.set('AAPL', marketError('not_found'));
    world.provider.candleErrors.set('MSFT', marketError('plan'));
    world.provider.candleErrors.set('KO', marketError('not_found'));
    world.provider.candleErrors.set('EUR/USD', marketError('plan'));

    const summary = await handler.run({ scope: 'markets' });

    expect(summary.failures).toBe(4);
    expect(world.marker.recorded).toHaveLength(1);
  });

  it('interrumpido por el apagado a mitad: no anota nada', async () => {
    const { world, handler } = await setup(FIVE);
    const original = world.candles.upsert.bind(world.candles);
    world.candles.upsert = async (...args) => {
      const written = await original(...args);
      world.stop();
      return written;
    };

    await handler.run({ scope: 'markets' });

    expect(world.provider.calls.getCandles).toHaveLength(1);
    expect(world.marker.recorded).toEqual([]);
  });

  it('sin símbolos seguidos no hay nada que dar por hecho: no anota', async () => {
    const { world, handler } = await setup([]);

    await handler.run({ scope: 'markets' });

    expect(world.marker.recorded).toEqual([]);
  });
});
