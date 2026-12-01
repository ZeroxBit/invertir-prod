import { describe, expect, it } from 'vitest';
import { legendAt, percentChange } from './legend';
import { makeCandle } from './test-helpers';

const CANDLES = [
  makeCandle(1, { open: 100, high: 105, low: 98, close: 104, volume: 10 }),
  makeCandle(2, { open: 104, high: 110, low: 103, close: 109.2, volume: 20 }),
  makeCandle(3, { open: 109, high: 109.5, low: 100, close: 102, volume: 30 }),
];

describe('legendAt', () => {
  it('muestra O/H/L/C y el volumen de la vela', () => {
    expect(legendAt(CANDLES, 1)).toMatchObject({
      time: 2,
      open: 104,
      high: 110,
      low: 103,
      close: 109.2,
      volume: 20,
    });
  });

  it('mide el cambio contra el cierre de la vela anterior', () => {
    const legend = legendAt(CANDLES, 1);
    expect(legend?.change).toBeCloseTo(5.2, 10);
    expect(legend?.changePercent).toBeCloseTo(5, 10);

    const down = legendAt(CANDLES, 2);
    expect(down?.change).toBeCloseTo(-7.2, 10);
    expect(down?.changePercent).toBeCloseTo((-7.2 / 109.2) * 100, 10);
  });

  it('en la primera vela mide contra su apertura', () => {
    const first = legendAt(CANDLES, 0);
    expect(first?.change).toBe(4);
    expect(first?.changePercent).toBe(4);
  });

  it('devuelve null sin vela en esa posición', () => {
    expect(legendAt(CANDLES, 3)).toBeNull();
    expect(legendAt(CANDLES, -1)).toBeNull();
    expect(legendAt([], 0)).toBeNull();
  });

  it('el porcentaje es null si la referencia es 0', () => {
    expect(legendAt([makeCandle(1, { open: 0, close: 1 })], 0)?.changePercent).toBeNull();
  });
});

describe('percentChange', () => {
  it('calcula el cambio en porcentaje', () => {
    expect(percentChange(200, 210)).toBeCloseTo(5, 10);
    expect(percentChange(200, 150)).toBeCloseTo(-25, 10);
    expect(percentChange(0, 10)).toBeNull();
  });
});
