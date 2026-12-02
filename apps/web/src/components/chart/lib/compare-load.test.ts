import type { Candle, InstrumentDetail } from '@invertir/shared';
import { describe, expect, it, vi } from 'vitest';
import { loadCompared, type CompareRequest } from './compare-load';
import { makeCandle, utc } from './test-helpers';

const CANDLES: Candle[] = [0, 1, 2, 3].map((i) => makeCandle(utc(2026, 11, 27) + i * 86_400));

const instrument = (over: Partial<InstrumentDetail> = {}) =>
  ({
    symbol: 'MSFT',
    name: 'Microsoft',
    intraday: true,
    tracked: true,
    ...over,
  }) as InstrumentDetail;

const REQUEST: CompareRequest = {
  interval: '1d',
  query: { interval: '1d', from: '2025-12-01', limit: 5000 },
  fallback: { interval: '1d', limit: 80 },
  visible: { fromSeconds: utc(2026, 11, 28) },
  fallbackVisible: { lastCount: 80 },
};

function fetchers(
  over: { instrument?: InstrumentDetail; candles?: Candle[][]; fail?: unknown } = {},
) {
  const queue = [...(over.candles ?? [CANDLES])];
  return {
    getInstrument: vi.fn(async () => {
      if (over.fail) throw over.fail;
      return over.instrument ?? instrument();
    }),
    getCandles: vi.fn(async () => ({ candles: queue.shift() ?? [] })),
  };
}

describe('loadCompared', () => {
  it('pide el instrumento y las velas con la misma petición que el principal', async () => {
    const f = fetchers();

    const result = await loadCompared('MSFT', 'k', REQUEST, f);

    expect(f.getCandles).toHaveBeenCalledWith('MSFT', REQUEST.query);
    expect(result).toEqual({
      key: 'k',
      status: 'ready',
      name: 'Microsoft',
      candles: CANDLES,
      visibleStart: 1, // 28 nov
    });
  });

  it('un instrumento SIN seguimiento no tiene velas: "Sin datos", sin pedirlas', async () => {
    const f = fetchers({ instrument: instrument({ tracked: false }) });

    const result = await loadCompared('AMD', 'k', REQUEST, f);

    expect(result).toMatchObject({ status: 'no-data', name: 'Microsoft', candles: [] });
    expect(f.getCandles).not.toHaveBeenCalled();
  });

  it('uno sin intradía con un intervalo intradía: "Solo velas diarias", sin pedirlas', async () => {
    const f = fetchers({
      instrument: instrument({ intraday: false, name: 'iShares Core S&P 500' }),
    });

    for (const interval of ['1m', '5m', '15m', '30m', '1h', '4h'] as const) {
      const result = await loadCompared('CSPX.L', 'k', { ...REQUEST, interval }, f);
      expect(result.status).toBe('daily-only');
    }
    expect(f.getCandles).not.toHaveBeenCalled();
  });

  it('uno sin intradía con velas diarias, semanales o mensuales se carga con normalidad', async () => {
    for (const interval of ['1d', '1w', '1M'] as const) {
      const f = fetchers({ instrument: instrument({ intraday: false }) });
      const result = await loadCompared('CSPX.L', 'k', { ...REQUEST, interval }, f);
      expect(result.status).toBe('ready');
    }
  });

  it('un rango vacío usa la alternativa (fin de semana), como el principal', async () => {
    const f = fetchers({ candles: [[], CANDLES] });

    const result = await loadCompared('MSFT', 'k', REQUEST, f);

    expect(f.getCandles).toHaveBeenNthCalledWith(2, 'MSFT', REQUEST.fallback);
    expect(result.status).toBe('ready');
    expect(result.visibleStart).toBe(0); // últimas 80: todas
  });

  it('sin velas ni en la alternativa: "Sin datos"', async () => {
    const result = await loadCompared('MSFT', 'k', REQUEST, fetchers({ candles: [[], []] }));

    expect(result).toMatchObject({ status: 'no-data', candles: [] });
  });

  it('un fallo es el estado "error" de ese símbolo, no una excepción', async () => {
    const result = await loadCompared('MSFT', 'k', REQUEST, fetchers({ fail: new Error('500') }));

    expect(result).toMatchObject({ status: 'error', candles: [] });
  });

  it('un fallo al pedir las velas también', async () => {
    const f = fetchers();
    f.getCandles.mockRejectedValueOnce(new Error('red'));

    expect((await loadCompared('MSFT', 'k', REQUEST, f)).status).toBe('error');
  });

  it('una cancelación sí se propaga (la gestiona quien llama)', async () => {
    const abort = new DOMException('cancelado', 'AbortError');

    await expect(loadCompared('MSFT', 'k', REQUEST, fetchers({ fail: abort }))).rejects.toBe(abort);
  });
});
