import { describe, expect, it } from 'vitest';

import { TIMEFRAMES, isTimeframe } from './market';

describe('isTimeframe', () => {
  it.each(TIMEFRAMES)('acepta el timeframe válido %s', (value) => {
    expect(isTimeframe(value)).toBe(true);
  });

  it.each(['2m', '1D', '', 'abc'])('rechaza el string inválido %j', (value) => {
    expect(isTimeframe(value)).toBe(false);
  });

  it.each([null, undefined, 5, {}, []])('rechaza el valor no string %j', (value) => {
    expect(isTimeframe(value)).toBe(false);
  });

  it('distingue entre un minuto (1m) y un mes (1M)', () => {
    expect(isTimeframe('1m')).toBe(true);
    expect(isTimeframe('1M')).toBe(true);
  });
});

describe('TIMEFRAMES', () => {
  it('no tiene duplicados', () => {
    expect(new Set(TIMEFRAMES).size).toBe(TIMEFRAMES.length);
  });
});
