import { describe, expect, it } from 'vitest';

import { createWorld, IN_SESSION, marketError } from '../../../test/helpers/world';
import { BackfillHandler } from './backfill.handler';
import { IntradaySyncHandler } from './intraday-sync.handler';

const TRACKED = ['AAPL', 'BTC/USD', 'CSPX.L'];
const MINUTE = 60;

/**
 * El backfill de "un backfill previo evita que intraday-sync pida de más" pide 5000 velas de 1m y
 * 5000 diarias; el proveedor apunta ese `limit` pero genera solo MAX_CANDLES (si no, con la máquina
 * cargada pasa del timeout de 5 s). El test comprueba qué pide después intraday-sync, no el
 * volumen del histórico.
 */
const MAX_CANDLES = 50;

async function setup(tracked: string[] = TRACKED) {
  const world = await createWorld(tracked, IN_SESSION, { maxCandles: MAX_CANDLES });
  const intraday = new IntradaySyncHandler({
    ...world.context,
    provider: world.provider,
    instruments: world.instruments,
    candles: world.candles,
  });
  const backfill = new BackfillHandler({
    ...world.context,
    provider: world.provider,
    candles: world.candles,
    getDailyOnlySymbols: world.getDailyOnlySymbols,
    getHistoryOnlySymbols: world.getHistoryOnlySymbols,
    retryGuard: world.retryGuard,
    portfolio: world.portfolio,
  });
  return { world, intraday, backfill };
}

/** Deja velas de 1 minuto cargadas sin recorrer las 5000 del backfill (el mock es lento). */
async function seedMinuteCandles(world: Awaited<ReturnType<typeof createWorld>>, symbol: string) {
  const candles = await world.provider.getCandles(symbol, '1m', { limit: 30 });
  await world.candles.upsert('1m', world.instruments.idOf(symbol), candles);
  world.provider.calls.getCandles.length = 0;
}

describe('IntradaySyncHandler', () => {
  it('pide velas de 1 minuto desde la última guardada y las escribe', async () => {
    const { world, intraday } = await setup(['AAPL']);
    await seedMinuteCandles(world, 'AAPL');
    const lastBefore = world.candles.lastTime('1m', 'AAPL') as number;
    world.setNow(new Date(world.now().getTime() + 10 * 60_000));

    const summary = await intraday.run();

    const [call] = world.provider.calls.getCandles;
    expect(call).toMatchObject({ symbol: 'AAPL', interval: '1m' });
    expect(call?.opts?.from?.getTime()).toBe(lastBefore * 1000);
    expect(summary).toMatchObject({ symbols: 1, failures: 0 });
    expect(summary.rows).toBeGreaterThanOrEqual(10);
    expect(world.candles.lastTime('1m', 'AAPL')).toBeGreaterThanOrEqual(lastBefore + 10 * MINUTE);
  });

  it('tras un hueco largo se pide desde la última vela y llegan las más recientes: un solo crédito y datos reales, pero el tramo intermedio queda sin velas de 1 minuto', async () => {
    const { world, intraday } = await setup(['BTC/USD']);
    // La última vela de 1 minuto guardada es de hace 30 días (la cripto cotiza 24 h: 43 200 minutos).
    const monthAgo = new Date(world.now().getTime() - 30 * 86_400_000);
    world.setNow(monthAgo);
    await seedMinuteCandles(world, 'BTC/USD');
    const lastBefore = world.candles.lastTime('1m', 'BTC/USD') as number;
    world.setNow(IN_SESSION);

    const summary = await intraday.run();

    expect(world.provider.calls.getCandles).toHaveLength(1);
    expect(summary.failures).toBe(0);
    // El proveedor devuelve como mucho 5000 velas y siempre las más recientes: llegan hasta ahora...
    const newest = world.candles.lastTime('1m', 'BTC/USD') as number;
    expect(newest).toBeGreaterThanOrEqual(IN_SESSION.getTime() / 1000 - 60);
    // ... pero lo que hay entre la antigua y las nuevas (unos 26 días) no se rellena.
    const stored = [
      ...(world.candles.candles['1m'].get(world.instruments.idOf('BTC/USD'))?.keys() ?? []),
    ]
      .sort((a, b) => a - b)
      .filter((time) => time > lastBefore);
    expect(stored.length).toBeLessThanOrEqual(5000);
    expect(stored[0]).toBeGreaterThan(lastBefore + 20 * 86_400);
  });

  it('con la cripto sincroniza aunque sea fin de semana', async () => {
    const { world, intraday } = await setup(['BTC/USD']);
    world.setNow(new Date('2026-11-28T16:00:00Z'));
    await seedMinuteCandles(world, 'BTC/USD');
    world.setNow(new Date('2026-11-28T16:20:00Z'));

    await intraday.run();

    expect(world.provider.calls.getCandles.map((c) => c.symbol)).toEqual(['BTC/USD']);
  });

  it('los ETF irlandeses no entran: no tienen intradía', async () => {
    const { world, intraday } = await setup(['CSPX.L', 'AAPL']);
    await seedMinuteCandles(world, 'AAPL');
    await world.candles.upsert('1m', world.instruments.idOf('CSPX.L'), [
      { time: 1795996800, open: 1, high: 1, low: 1, close: 1, volume: 0 },
    ]);
    world.setNow(new Date(world.now().getTime() + 5 * 60_000));

    await intraday.run();

    expect(world.provider.calls.getCandles.map((c) => c.symbol)).toEqual(['AAPL']);
  });

  it('deja para backfill los símbolos que no tienen ninguna vela', async () => {
    const { world, intraday } = await setup(['AAPL']);

    const summary = await intraday.run();

    expect(world.provider.calls.getCandles).toEqual([]);
    expect(summary.symbols).toBe(0);
  });

  it('tras el cierre hace UNA pasada final y no la repite', async () => {
    const { world, intraday } = await setup(['AAPL']);
    await seedMinuteCandles(world, 'AAPL');
    // El proveedor no trae velas nuevas: así la última guardada sigue anterior al cierre.
    const calls: string[] = [];
    world.provider.getCandles = async (symbol) => {
      calls.push(symbol);
      return [];
    };

    world.setNow(new Date('2026-11-30T22:00:00Z')); // cierre a las 21:00 UTC
    await intraday.run();
    world.setNow(new Date('2026-11-30T23:00:00Z'));
    await intraday.run();

    expect(calls).toEqual(['AAPL']);
  });

  it('no hace pasada final si la última vela de la sesión ya está guardada', async () => {
    const { world, intraday } = await setup(['AAPL']);
    world.setNow(new Date('2026-11-30T20:59:30Z'));
    await seedMinuteCandles(world, 'AAPL'); // llega hasta las 20:59
    world.setNow(new Date('2026-11-30T22:00:00Z'));

    const summary = await intraday.run();

    expect(summary.symbols).toBe(0);
    expect(world.provider.calls.getCandles).toEqual([]);
  });

  it('con el mercado cerrado y sin pasada pendiente no gasta ninguna llamada', async () => {
    const { world, intraday } = await setup(['AAPL']);
    world.setNow(new Date('2026-12-04T20:59:30Z')); // viernes, un minuto antes del cierre
    await seedMinuteCandles(world, 'AAPL');
    world.setNow(new Date('2026-12-05T15:00:00Z')); // sábado

    await intraday.run();

    expect(world.provider.calls.getCandles).toEqual([]);
  });

  it('un fallo de un símbolo no impide sincronizar los demás', async () => {
    const { world, intraday } = await setup(['AAPL', 'BTC/USD']);
    await seedMinuteCandles(world, 'AAPL');
    await seedMinuteCandles(world, 'BTC/USD');
    world.provider.candleErrors.set('AAPL', marketError('network'));
    world.setNow(new Date(world.now().getTime() + 5 * 60_000));

    const summary = await intraday.run();

    expect(summary.failures).toBe(1);
    expect(world.provider.calls.getCandles.map((c) => c.symbol)).toEqual(['AAPL', 'BTC/USD']);
    expect(summary.rows).toBeGreaterThan(0);
  });

  it('un backfill previo evita que intraday-sync pida de más', async () => {
    const { world, intraday, backfill } = await setup(['BTC/USD']);
    await backfill.run();
    world.provider.calls.getCandles.length = 0;
    world.setNow(new Date(world.now().getTime() + 3 * 60_000));

    await intraday.run();

    const [call] = world.provider.calls.getCandles;
    expect(call?.opts?.limit).toBeUndefined();
    expect(call?.opts?.from).toBeInstanceOf(Date);
  });
});
