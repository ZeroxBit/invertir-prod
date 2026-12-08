import type { MarketDataProvider } from '@invertir/market-data';
import type { Candle, InstrumentType } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import { DAILY_GAP_DAYS, fillDailyGap, gapLimit, isBehind } from './daily-gap';

const DAY_MS = 86_400_000;
const NOW = new Date('2026-11-30T16:00:00Z');
const daysBefore = (days: number, from: Date = NOW) => new Date(from.getTime() - days * DAY_MS);

describe('isBehind', () => {
  const last = new Date('2026-11-01T00:00:00Z');

  it('con 7 días justos de retraso (un fin de semana largo) todavía no falta nada', () => {
    expect(DAILY_GAP_DAYS).toBe(7);
    expect(isBehind(last, new Date(last.getTime() + 7 * DAY_MS))).toBe(false);
  });

  it('con más de 7 días de retraso falta un tramo', () => {
    expect(isBehind(last, new Date(last.getTime() + 7 * DAY_MS + 1))).toBe(true);
  });

  it('una vela más nueva que la referencia no está atrasada', () => {
    expect(isBehind(new Date('2026-11-20T00:00:00Z'), new Date('2026-11-10T00:00:00Z'))).toBe(
      false,
    );
  });
});

describe('gapLimit', () => {
  it('son los días naturales del hueco más una ventana de daily-sync (10)', () => {
    expect(gapLimit(daysBefore(40), NOW)).toBe(50);
    expect(gapLimit(daysBefore(8), NOW)).toBe(18);
  });

  it('redondea hacia arriba y nunca baja de la ventana de 10', () => {
    expect(gapLimit(new Date(NOW.getTime() - 8.2 * DAY_MS), NOW)).toBe(19);
    expect(gapLimit(NOW, NOW)).toBe(10);
    expect(gapLimit(new Date(NOW.getTime() + DAY_MS), NOW)).toBe(10);
  });

  it('con un hueco enorme pide como mucho 5000 velas (el máximo del proveedor)', () => {
    expect(gapLimit(daysBefore(9000), NOW)).toBe(5000);
    expect(gapLimit(daysBefore(4995), NOW)).toBe(5000);
  });
});

describe('fillDailyGap', () => {
  /** Serie diaria de 400 días que termina hoy, con cierre 100 + posición. */
  const SERIES: Candle[] = Array.from({ length: 400 }, (_, i) => {
    const date = daysBefore(399 - i, new Date('2026-11-30T00:00:00Z'));
    return { time: date.getTime() / 1000, open: 1, high: 1, low: 1, close: 100 + i, volume: 1 };
  });

  /** Proveedor que sirve las últimas `limit` velas de {@link SERIES} y apunta las peticiones. */
  function setup(options: { serve?: (limit: number) => Candle[]; storedFactor?: number } = {}) {
    const limits: Array<number | undefined> = [];
    const provider = {
      getCandles: async (_symbol: string, _interval: string, opts?: { limit?: number }) => {
        limits.push(opts?.limit);
        const limit = opts?.limit ?? 500;
        return options.serve ? options.serve(limit) : SERIES.slice(-limit);
      },
    } as unknown as MarketDataProvider;
    // Lo guardado: todas las velas hasta hace 40 días, con la escala indicada.
    const factor = options.storedFactor ?? 1;
    const lastStored = daysBefore(40, new Date('2026-11-30T00:00:00Z'));
    const stored = new Map(
      SERIES.filter((c) => c.time <= lastStored.getTime() / 1000).map((c) => [
        c.time,
        c.close * factor,
      ]),
    );
    const queried: number[][] = [];
    const candles = {
      closesAt: async (_id: number, times: readonly number[]) => {
        queried.push([...times]);
        return new Map(times.filter((t) => stored.has(t)).map((t) => [t, stored.get(t) as number]));
      },
    };
    const logger = recordingLogger();
    const run = (type: InstrumentType = 'stock', symbol = 'AAPL', last: Date = lastStored) =>
      fillDailyGap({ provider, candles, logger }, { id: 1, symbol, type }, last, NOW);
    return { run, limits, logger, queried, lastStored };
  }

  it('si lo pedido se solapa con lo guardado y la escala es la misma, devuelve esas velas con una sola petición', async () => {
    const { run, limits, lastStored } = setup();

    const candles = await run();

    expect(limits).toEqual([gapLimit(lastStored, NOW)]);
    expect(candles).toHaveLength(gapLimit(lastStored, NOW));
    expect(candles[candles.length - 1]?.time).toBe(SERIES[399]?.time);
  });

  it('si el proveedor no tiene nada posterior a la última guardada, devuelve una lista vacía', async () => {
    const { run, limits } = setup({ serve: () => SERIES.slice(0, 300).slice(-10) });

    expect(await run()).toEqual([]);
    expect(limits).toHaveLength(1);
  });

  it('un proveedor que no devuelve velas tampoco aporta nada', async () => {
    const { run } = setup({ serve: () => [] });

    expect(await run()).toEqual([]);
  });

  it('si hubo un split durante el hueco (lo guardado vale 4 veces), recarga el histórico completo', async () => {
    const { run, limits, logger, lastStored } = setup({ storedFactor: 4 });

    const candles = await run();

    expect(limits).toEqual([gapLimit(lastStored, NOW), 5000]);
    expect(candles).toHaveLength(400);
    expect(logger.text('warn')).toContain('AAPL parece haber tenido un split durante el hueco');
  });

  it('con un movimiento fuerte normal (lo guardado no cambia) no recarga', async () => {
    const { run, limits, logger } = setup();

    await run();

    expect(limits).toHaveLength(1);
    expect(logger.text('warn')).toBe('');
  });

  it('si lo pedido no se solapa con nada guardado, no se puede comprobar la escala: pide el histórico completo', async () => {
    // El proveedor sirve menos velas de las pedidas (un historial corto) y todas son posteriores a lo
    // guardado (que termina hace 40 días).
    const { run, limits, logger, lastStored } = setup({
      serve: (limit) => (limit >= 5000 ? SERIES : SERIES.slice(-30)),
    });

    const candles = await run();

    expect(limits).toEqual([gapLimit(lastStored, NOW), 5000]);
    expect(candles).toHaveLength(400);
    expect(logger.text('warn')).toContain('no se solapan lo bastante');
  });

  it('con solo 2 sesiones coincidentes tampoco se puede concluir nada: histórico completo', async () => {
    // Las 42 últimas velas llegan justo a las 2 últimas guardadas.
    const { run, limits, lastStored } = setup({
      serve: (limit) => (limit >= 5000 ? SERIES : SERIES.slice(-42)),
    });

    await run();

    expect(limits).toEqual([gapLimit(lastStored, NOW), 5000]);
  });

  it.each<[string, InstrumentType, string]>([
    ['una divisa', 'forex', 'EUR/USD'],
    ['una cripto', 'crypto', 'BTC/USD'],
    ['un ETF irlandés', 'etf', 'CSPX.L'],
  ])('para %s no hay split: una sola petición aunque no se solape', async (_name, type, symbol) => {
    const { run, limits, queried } = setup({ serve: () => SERIES.slice(-30) });

    const candles = await run(type, symbol);

    expect(limits).toHaveLength(1);
    expect(candles).toHaveLength(30);
    expect(queried).toEqual([]);
  });

  it('con un hueco que ya pide las 5000 velas no hay nada más que pedir', async () => {
    const { run, limits } = setup({ serve: () => SERIES.slice(-30) });

    await run('stock', 'AAPL', daysBefore(6000));

    expect(limits).toEqual([5000]);
  });

  it('si la recarga completa trae menos velas que la petición corta, falla sin devolver nada', async () => {
    const { run, limits } = setup({
      storedFactor: 4,
      serve: (limit) => (limit >= 5000 ? SERIES.slice(-5) : SERIES.slice(-limit)),
    });

    await expect(run()).rejects.toThrow('devolvió solo 5 velas');
    expect(limits).toHaveLength(2);
  });
});
