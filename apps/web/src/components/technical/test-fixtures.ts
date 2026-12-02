import {
  PIVOT_LABELS,
  TECHNICAL_TIMEFRAMES,
  type MovingAverageRow,
  type OscillatorRow,
  type PivotRow,
  type Signal,
  type SignalTally,
  type TechnicalAnalysis,
  type TechnicalSummaryResponse,
} from '@invertir/shared';

/** Recuento de señales de ejemplo; `overrides` pisa cualquier campo. */
export function makeTally(overrides: Partial<SignalTally> = {}): SignalTally {
  return { signal: 'buy', score: 0.3, buy: 7, sell: 2, neutral: 3, ...overrides };
}

const reading = (value: number | null, signal: Signal | null) => ({ value, signal });

/** Las 6 medias de AAPL de ejemplo; la SMA de 200 periodos no tiene velas suficientes. */
export function makeMovingAverages(): MovingAverageRow[] {
  return [
    { period: 5, simple: reading(350.12, 'buy'), exponential: reading(351.4, 'buy') },
    { period: 10, simple: reading(348.9, 'buy'), exponential: reading(349.5, 'buy') },
    { period: 20, simple: reading(345.25, 'buy'), exponential: reading(346.1, 'buy') },
    { period: 50, simple: reading(360.75, 'sell'), exponential: reading(355.2, 'sell') },
    { period: 100, simple: reading(340, 'neutral'), exponential: reading(341.33, 'buy') },
    { period: 200, simple: reading(null, null), exponential: reading(330.5, 'buy') },
  ];
}

/** Osciladores de ejemplo: con nota, sin señal (ATR) y sin datos (CCI). */
export function makeOscillators(): OscillatorRow[] {
  return [
    { id: 'rsi', name: 'RSI(14)', value: 72.456, signal: 'neutral', note: 'Sobrecompra' },
    { id: 'macd', name: 'MACD(12,26,9)', value: 1.234, signal: 'buy' },
    { id: 'adx', name: 'ADX(14)', value: 31.9, signal: 'strong_buy' },
    { id: 'cci', name: 'CCI(14)', value: null, signal: null },
    { id: 'atr', name: 'ATR(14)', value: 5.678, signal: null, note: 'Volatilidad alta' },
  ];
}

/** Pivotes de ejemplo; DeMark solo tiene S1, pivote y R1. */
export function makePivots(): PivotRow[] {
  return [
    {
      method: 'classic',
      label: PIVOT_LABELS.classic,
      s3: 330.1,
      s2: 340.2,
      s1: 347.3,
      pivot: 352.4,
      r1: 358.5,
      r2: 364.6,
      r3: 372.7,
    },
    { method: 'demark', label: PIVOT_LABELS.demark, s1: 346.5, pivot: 351.25, r1: 357.75 },
  ];
}

/** Análisis técnico diario de AAPL de ejemplo (la última vela es la sesión del 1 de diciembre). */
export function makeAnalysis(overrides: Partial<TechnicalAnalysis> = {}): TechnicalAnalysis {
  return {
    symbol: 'AAPL',
    interval: '1d',
    available: true,
    asOf: '2026-12-01T00:00:00.000Z',
    price: 353.2,
    candles: 250,
    summary: {
      overall: makeTally({ signal: 'strong_buy', score: 0.62, buy: 12, sell: 2, neutral: 3 }),
      movingAverages: makeTally({ signal: 'buy', score: 0.45, buy: 8, sell: 2, neutral: 1 }),
      oscillators: makeTally({ signal: 'sell', score: -0.3, buy: 1, sell: 3, neutral: 2 }),
    },
    movingAverages: makeMovingAverages(),
    oscillators: makeOscillators(),
    pivots: makePivots(),
    ...overrides,
  };
}

/** Análisis sin velas (`available: false`). */
export function makeUnavailableAnalysis(interval: TechnicalAnalysis['interval'] = '1d') {
  return makeAnalysis({
    interval,
    available: false,
    asOf: null,
    price: null,
    candles: 0,
    summary: null,
    movingAverages: [],
    oscillators: [],
    pivots: [],
  });
}

/**
 * Resumen por temporalidad de ejemplo: todas con señal salvo las de `unavailable`, que quedan sin
 * datos.
 */
export function makeSummary(
  unavailable: readonly string[] = [],
  signals: Partial<Record<string, SignalTally>> = {},
): TechnicalSummaryResponse {
  return {
    symbol: 'AAPL',
    items: TECHNICAL_TIMEFRAMES.map((interval) =>
      unavailable.includes(interval)
        ? { interval, available: false, overall: null }
        : { interval, available: true, overall: signals[interval] ?? makeTally() },
    ),
  };
}
