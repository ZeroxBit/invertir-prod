import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { createWorld, IN_SESSION, marketError } from '../../../test/helpers/world';
import { BackfillHandler } from './backfill.handler';

const TRACKED = ['AAPL', 'BTC/USD', 'CSPX.L'];

/**
 * Generar 5000 velas por símbolo e intervalo cuesta al mock de ~1 s (1 minuto) a varios
 * segundos (diarias de cripto y divisas), y con la máquina cargada pasaba del timeout de 5 s.
 * Estos tests comprueban QUÉ pide el handler (símbolos, intervalos y `limit`) y que lo que recibe
 * se guarda, no cuánto cuesta generar el histórico: el proveedor apunta el `limit` real (5000)
 * pero genera solo MAX_CANDLES velas. El volumen completo (5000 velas de 1m, miles diarias) se
 * comprueba en `test/integration/handlers.integration.test.ts`, con BD real.
 */
const MAX_CANDLES = 50;

async function setup(tracked: string[] = TRACKED) {
  const world = await createWorld(tracked, IN_SESSION, { maxCandles: MAX_CANDLES });
  const handler = new BackfillHandler({
    ...world.context,
    provider: world.provider,
    candles: world.candles,
  });
  return { world, handler };
}

describe('BackfillHandler', () => {
  it('carga velas 1d (limit 5000) de todos los seguidos y 1m (limit 5000) solo de los de intradía', async () => {
    const { world, handler } = await setup();

    const summary = await handler.run();

    const requests = world.provider.calls.getCandles.map(
      (call) => `${call.symbol}:${call.interval}:${call.opts?.limit}`,
    );
    expect(requests).toEqual([
      'AAPL:1d:5000',
      'AAPL:1m:5000',
      'BTC/USD:1d:5000',
      'BTC/USD:1m:5000',
      'CSPX.L:1d:5000',
    ]);
    expect(summary.symbols).toBe(3);
    expect(summary.failures).toBe(0);
    // Todo lo que devolvió el proveedor quedó guardado, y de los ETF irlandeses nada de 1m.
    for (const symbol of ['AAPL', 'BTC/USD']) {
      expect(world.candles.count('1d', symbol)).toBe(MAX_CANDLES);
      expect(world.candles.count('1m', symbol)).toBe(MAX_CANDLES);
    }
    expect(world.candles.count('1d', 'CSPX.L')).toBe(MAX_CANDLES);
    expect(world.candles.count('1m', 'CSPX.L')).toBe(0);
  });

  it('los ETF irlandeses nunca piden velas de 1 minuto', async () => {
    const { world, handler } = await setup(['CSPX.L', 'SXR8.DE']);

    await handler.run();

    expect(world.provider.calls.getCandles.every((call) => call.interval === '1d')).toBe(true);
    expect(world.provider.calls.getCandles).toHaveLength(2);
  });

  it('solo toca lo que falta: no repite los símbolos que ya tienen velas', async () => {
    const { world, handler } = await setup(['AAPL']);
    await handler.run();
    world.provider.calls.getCandles.length = 0;

    const second = await handler.run();

    expect(second).toMatchObject({ symbols: 0, rows: 0 });
    expect(world.provider.calls.getCandles).toEqual([]);
  });

  it('pide 1m a un símbolo que ya tenía 1d pero no 1m', async () => {
    const { world, handler } = await setup(['AAPL']);
    await world.candles.upsert('1d', world.instruments.idOf('AAPL'), [
      { time: 1795996800, open: 1, high: 2, low: 1, close: 2, volume: 1 },
    ]);

    await handler.run();

    expect(world.provider.calls.getCandles.map((c) => c.interval)).toEqual(['1m']);
  });

  it('el fallo de un símbolo no tumba a los demás; si es reintentable el job se reintenta', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD']);
    world.provider.candleErrors.set('EUR/USD', marketError('network'));

    await expect(handler.run()).rejects.toThrow(/network/);

    // Aun así, lo que sí se pudo cargar quedó guardado.
    expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0);
    expect(world.candles.count('1d', 'EUR/USD')).toBe(0);
    expect(world.logger.text('warn')).toContain('velas 1d de EUR/USD');
  });

  it('un reintento solo rehace los símbolos que fallaron', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD']);
    world.provider.candleErrors.set('EUR/USD', marketError('rate_limit'));
    await expect(handler.run()).rejects.toThrow();
    world.provider.candleErrors.clear();
    world.provider.calls.getCandles.length = 0;

    await handler.run();

    expect(new Set(world.provider.calls.getCandles.map((c) => c.symbol))).toEqual(
      new Set(['EUR/USD']),
    );
  });

  it('un símbolo que no existe en el proveedor (not_found) no tumba el job', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.provider.candleErrors.set('MSFT', marketError('not_found'));

    const summary = await handler.run();

    expect(summary.failures).toBe(2); // 1d y 1m de MSFT
    expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0);
  });

  it('budget_exhausted para el job en el acto y sin reintentos', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.provider.candleErrors.set('AAPL', marketError('budget_exhausted'));

    await expect(handler.run()).rejects.toBeInstanceOf(UnrecoverableError);
    expect(world.provider.calls.getCandles.map((c) => c.symbol)).toEqual(['AAPL']);
  });

  it('si todo falla con plan o bad_request, el job falla sin reintentos', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.provider.candleErrors.set('AAPL', marketError('plan'));

    await expect(handler.run()).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('para entre símbolos si se está apagando el worker', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.stop();

    const summary = await handler.run();

    expect(world.provider.calls.getCandles).toEqual([]);
    expect(summary.rows).toBe(0);
    expect(world.logger.text('warn')).toContain('apagado');
  });
});
