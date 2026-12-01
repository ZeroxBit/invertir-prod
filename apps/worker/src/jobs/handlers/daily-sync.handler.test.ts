import { IRISH_ETFS } from '@invertir/market-data';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { createWorld, marketError } from '../../../test/helpers/world';
import { DailySyncHandler } from './daily-sync.handler';

const TRACKED = ['AAPL', 'EUR/USD', 'BTC/USD', 'CSPX.L', 'SXR8.DE'];

async function setup(tracked: string[] = TRACKED) {
  const world = await createWorld(tracked);
  const handler = new DailySyncHandler({
    ...world.context,
    provider: world.provider,
    instruments: world.instruments,
    candles: world.candles,
    sink: world.sink,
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
});
