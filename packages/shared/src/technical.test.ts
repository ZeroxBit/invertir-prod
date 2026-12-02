import { describe, expect, it } from 'vitest';

import { isIntraday } from './time';
import { TIMEFRAMES } from './market';
import {
  PIVOT_LABELS,
  PIVOT_METHOD_IDS,
  SIGNALS,
  SIGNAL_LABELS,
  TECHNICAL_DEFAULT_TIMEFRAME,
  TECHNICAL_MAX_CANDLES,
  TECHNICAL_TIMEFRAMES,
  type MovingAverageRow,
  type OscillatorRow,
  type PivotRow,
  type TechnicalAnalysis,
  type TechnicalSummaryResponse,
} from './technical';

describe('SIGNALS', () => {
  it('van de la más bajista a la más alcista', () => {
    expect(SIGNALS).toEqual(['strong_sell', 'sell', 'neutral', 'buy', 'strong_buy']);
  });

  it('cada señal tiene su texto en español, y solo ellas', () => {
    expect(Object.keys(SIGNAL_LABELS).sort()).toEqual([...SIGNALS].sort());
    expect(SIGNAL_LABELS).toEqual({
      strong_sell: 'Venta fuerte',
      sell: 'Venta',
      neutral: 'Neutral',
      buy: 'Compra',
      strong_buy: 'Compra fuerte',
    });
  });
});

describe('TECHNICAL_TIMEFRAMES', () => {
  it('son 8, de menor a mayor', () => {
    expect(TECHNICAL_TIMEFRAMES).toEqual(['5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']);
  });

  it('son temporalidades de las velas (sin 1m) y conservan su orden', () => {
    for (const timeframe of TECHNICAL_TIMEFRAMES) {
      expect(TIMEFRAMES).toContain(timeframe);
    }
    expect(TECHNICAL_TIMEFRAMES).not.toContain('1m' as never);
    expect(
      TIMEFRAMES.filter((tf) => (TECHNICAL_TIMEFRAMES as readonly string[]).includes(tf)),
    ).toEqual([...TECHNICAL_TIMEFRAMES]);
  });

  it('cinco son intradía y tres diarias o mayores (las únicas de los ETF irlandeses)', () => {
    expect(TECHNICAL_TIMEFRAMES.filter(isIntraday)).toEqual(['5m', '15m', '30m', '1h', '4h']);
    expect(TECHNICAL_TIMEFRAMES.filter((tf) => !isIntraday(tf))).toEqual(['1d', '1w', '1M']);
  });

  it('la temporalidad por defecto es la diaria y es una de ellas', () => {
    expect(TECHNICAL_DEFAULT_TIMEFRAME).toBe('1d');
    expect(TECHNICAL_TIMEFRAMES).toContain(TECHNICAL_DEFAULT_TIMEFRAME);
  });

  it('el máximo de velas del análisis es 300 (más que las 200 de la media más larga)', () => {
    expect(TECHNICAL_MAX_CANDLES).toBe(300);
    expect(TECHNICAL_MAX_CANDLES).toBeGreaterThan(200);
  });
});

describe('PIVOT_METHOD_IDS', () => {
  it('son los cinco métodos, en orden, con su nombre en español', () => {
    expect(PIVOT_METHOD_IDS).toEqual(['classic', 'fibonacci', 'camarilla', 'woodie', 'demark']);
    expect(PIVOT_METHOD_IDS.map((method) => PIVOT_LABELS[method])).toEqual([
      'Clásico',
      'Fibonacci',
      'Camarilla',
      'Woodie',
      'DeMark',
    ]);
  });
});

describe('contratos del análisis técnico', () => {
  it('permiten construir una respuesta con la forma esperada', () => {
    const average: MovingAverageRow = {
      period: 5,
      simple: { value: 100.5, signal: 'buy' },
      exponential: { value: null, signal: null },
    };
    const rsi: OscillatorRow = {
      id: 'rsi',
      name: 'RSI(14)',
      value: 72.1,
      signal: 'neutral',
      note: 'Sobrecompra',
    };
    const atr: OscillatorRow = { id: 'atr', name: 'ATR(14)', value: 2.3, signal: null };
    const demark: PivotRow = { method: 'demark', label: 'DeMark', s1: 1, pivot: 2, r1: 3 };
    const tally = { signal: 'buy', score: 0.3, buy: 5, sell: 2, neutral: 3 } as const;
    const analysis: TechnicalAnalysis = {
      symbol: 'AAPL',
      interval: '1d',
      available: true,
      asOf: '2026-12-01T00:00:00.000Z',
      price: 100.5,
      candles: 300,
      summary: { overall: tally, movingAverages: tally, oscillators: tally },
      movingAverages: [average],
      oscillators: [rsi, atr],
      pivots: [demark],
    };
    const summary: TechnicalSummaryResponse = {
      symbol: 'AAPL',
      items: [{ interval: '1d', available: true, overall: tally }],
    };

    expect(analysis.summary?.overall.signal).toBe('buy');
    expect(atr.signal).toBeNull();
    expect(atr).not.toHaveProperty('note');
    expect(demark).not.toHaveProperty('s2');
    expect(summary.items[0]?.overall?.score).toBe(0.3);
  });

  it('un análisis sin velas tiene listas vacías y resumen nulo', () => {
    const empty: TechnicalAnalysis = {
      symbol: 'NODATA',
      interval: '1h',
      available: false,
      asOf: null,
      price: null,
      candles: 0,
      summary: null,
      movingAverages: [],
      oscillators: [],
      pivots: [],
    };

    expect(empty.available).toBe(false);
    expect(empty.summary).toBeNull();
  });
});
