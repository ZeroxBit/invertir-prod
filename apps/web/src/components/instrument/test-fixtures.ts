import type { InstrumentDetail } from '@invertir/shared';
import { makeQuote } from '@/lib/realtime/test-utils';

/** Detalle de AAPL de ejemplo para los tests; `overrides` pisa cualquier campo. */
export function makeInstrument(overrides: Partial<InstrumentDetail> = {}): InstrumentDetail {
  return {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    micCode: 'XNGS',
    quote: makeQuote('AAPL', {
      price: 353.2,
      change: 1.62,
      changePercent: 0.4608,
      volume: 1_781_046,
      previousClose: 351.58,
      dayHigh: 353.72,
      dayLow: 353,
    }),
    intraday: true,
    tracked: true,
    stats: {
      fiftyTwoWeekHigh: 389.13,
      fiftyTwoWeekLow: 272.44,
      averageVolume30d: 48_056_188.9,
      sessions: 260,
    },
    ...overrides,
  };
}

/** EUR/USD de ejemplo: divisa, sin volumen y sin MIC. */
export function makeForex(overrides: Partial<InstrumentDetail> = {}): InstrumentDetail {
  return makeInstrument({
    symbol: 'EUR/USD',
    name: 'Euro / US Dollar',
    exchange: 'FOREX',
    type: 'forex',
    currency: 'USD',
    micCode: undefined,
    quote: makeQuote('EUR/USD', {
      price: 1.08058,
      change: -0.00684,
      changePercent: -0.63,
      volume: 0,
      previousClose: 1.08742,
      dayHigh: 1.0912,
      dayLow: 1.0801,
    }),
    stats: {
      fiftyTwoWeekHigh: 1.1253,
      fiftyTwoWeekLow: 1.0501,
      averageVolume30d: null,
      sessions: 260,
    },
    ...overrides,
  });
}
