import { describe, expect, it } from 'vitest';

import { bullBearPower, ema } from '../src';
import { aaplOhlcv, expectSeries, firstIndex, syntheticOhlcv } from './helpers';

/** EMA13 independiente: semilla con la media de los 13 primeros cierres y k = 2/14. */
function referenceEma(values: readonly number[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  const out: (number | null)[] = new Array<number | null>(values.length).fill(null);
  let previous = values.slice(0, period).reduce((sum, v) => sum + v, 0) / period;
  out[period - 1] = previous;
  for (let i = period; i < values.length; i++) {
    previous = values[i]! * k + previous * (1 - k);
    out[i] = previous;
  }
  return out;
}

describe('Bull/Bear Power (Elder Ray)', () => {
  for (const [label, data] of [
    ['AAPL (fixture)', aaplOhlcv()],
    ['sintético', syntheticOhlcv(400, 21)],
  ] as const) {
    it(`${label}: bull = H − EMA13(C) y bear = L − EMA13(C)`, () => {
      const trend = referenceEma(data.close, 13);
      const result = bullBearPower(data.high, data.low, data.close, 13);
      expectSeries(
        result.bull,
        trend.map((e, i) => (e === null ? null : data.high[i]! - e)),
        9,
      );
      expectSeries(
        result.bear,
        trend.map((e, i) => (e === null ? null : data.low[i]! - e)),
        9,
      );
      expect(firstIndex(result.bull)).toBe(12);
      expect(firstIndex(result.bear)).toBe(12);
    });

    it(`${label}: bull − bear = H − L y bull >= bear`, () => {
      const result = bullBearPower(data.high, data.low, data.close, 13);
      for (let i = 12; i < data.close.length; i++) {
        expect(result.bull[i]! - result.bear[i]!).toBeCloseTo(data.high[i]! - data.low[i]!, 9);
        expect(result.bull[i]!).toBeGreaterThanOrEqual(result.bear[i]!);
      }
    });
  }

  it('usa la misma EMA que `ema`', () => {
    const { high, low, close } = syntheticOhlcv(200, 3);
    const trend = ema(close, 13);
    const result = bullBearPower(high, low, close, 13);
    for (let i = 0; i < close.length; i++) {
      expect(result.bull[i]).toBe(trend[i] === null ? null : high[i]! - trend[i]!);
    }
  });

  it('acepta otro periodo', () => {
    const { high, low, close } = syntheticOhlcv(60, 4);
    const trend = referenceEma(close, 5);
    const result = bullBearPower(high, low, close, 5);
    expectSeries(
      result.bear,
      trend.map((e, i) => (e === null ? null : low[i]! - e)),
    );
  });
});
