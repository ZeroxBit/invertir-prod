import { describe, expect, it } from 'vitest';

import { MOVING_AVERAGE_PERIODS, evaluateMovingAverages } from './moving-averages';

const ramp = (n: number, start = 1, step = 1) =>
  Array.from({ length: n }, (_unused, i) => start + i * step);

describe('evaluateMovingAverages', () => {
  it('tiene una fila por periodo (5, 10, 20, 50, 100 y 200), con la SMA y la EMA', () => {
    const rows = evaluateMovingAverages(ramp(250));

    expect(MOVING_AVERAGE_PERIODS).toEqual([5, 10, 20, 50, 100, 200]);
    expect(rows.map((row) => row.period)).toEqual([5, 10, 20, 50, 100, 200]);
    for (const row of rows) {
      expect(row.simple.value).not.toBeNull();
      expect(row.exponential.value).not.toBeNull();
    }
  });

  it('sin cierres devuelve una lista vacía', () => {
    expect(evaluateMovingAverages([])).toEqual([]);
  });

  it('calcula la SMA y la EMA con los valores conocidos', () => {
    // Cierres 1..10: SMA(5) de 6..10 = 8. EMA(5): semilla SMA(1..5) = 3 y factor 1/3.
    const [row5] = evaluateMovingAverages(ramp(10));
    let ema = 3;
    for (let value = 6; value <= 10; value++) ema += (value - ema) / 3;

    expect(row5?.simple.value).toBe(8);
    expect(row5?.exponential.value).toBeCloseTo(ema, 6);
  });

  it('compra si el precio está por encima de la media (tendencia alcista)', () => {
    const rows = evaluateMovingAverages(ramp(250));

    for (const row of rows) {
      expect(row.simple.signal).toBe('buy');
      expect(row.exponential.signal).toBe('buy');
    }
  });

  it('vende si el precio está por debajo de la media (tendencia bajista)', () => {
    const rows = evaluateMovingAverages(ramp(250, 1000, -1));

    for (const row of rows) {
      expect(row.simple.signal).toBe('sell');
      expect(row.exponential.signal).toBe('sell');
    }
  });

  it('mezcla compras y ventas según la media: un rebote tras una caída larga', () => {
    // 100 velas bajando de 200 a 101 y 5 subiendo hasta 130: el precio (130) está por encima de las
    // medias cortas (5 y 10) y por debajo de la de 100, que aún recuerda la caída.
    const closes = [...ramp(100, 200, -1), 110, 120, 125, 128, 130];
    const rows = evaluateMovingAverages(closes);
    const signalOf = (period: number) => rows.find((row) => row.period === period)?.simple.signal;

    expect(signalOf(5)).toBe('buy');
    expect(signalOf(10)).toBe('buy');
    expect(signalOf(100)).toBe('sell');
    expect(signalOf(200)).toBeNull();
  });

  it('las medias sin velas suficientes quedan sin valor ni señal', () => {
    const rows = evaluateMovingAverages(ramp(30));
    const byPeriod = Object.fromEntries(rows.map((row) => [row.period, row]));

    for (const period of [5, 10, 20]) {
      expect(byPeriod[period]?.simple.value).not.toBeNull();
      expect(byPeriod[period]?.exponential.signal).not.toBeNull();
    }
    for (const period of [50, 100, 200]) {
      expect(byPeriod[period]?.simple).toEqual({ value: null, signal: null });
      expect(byPeriod[period]?.exponential).toEqual({ value: null, signal: null });
    }
  });

  it('una media aparece justo con `periodo` velas, y no con una menos', () => {
    const exact = evaluateMovingAverages(ramp(50)).find((row) => row.period === 50);
    const short = evaluateMovingAverages(ramp(49)).find((row) => row.period === 50);

    expect(exact?.simple.value).not.toBeNull();
    expect(exact?.exponential.value).not.toBeNull();
    expect(short?.simple.value).toBeNull();
    expect(short?.exponential.value).toBeNull();
  });

  it('con 199 velas la de 200 no cuenta y con 200 sí', () => {
    expect(evaluateMovingAverages(ramp(199)).at(-1)?.simple.signal).toBeNull();
    expect(evaluateMovingAverages(ramp(200)).at(-1)?.simple.signal).toBe('buy');
  });

  it('con una sola vela solo hay medias de periodo 1: ninguna de la tabla tiene datos', () => {
    const rows = evaluateMovingAverages([100]);

    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.simple.signal === null && row.exponential.signal === null)).toBe(
      true,
    );
  });

  it.each([100.1, 0.1, 1 / 3, 1.0842, 91_234.56789])(
    'una serie plana en %s es Neutral en todas las medias (la tolerancia absorbe el ruido numérico)',
    (price) => {
      const rows = evaluateMovingAverages(Array<number>(250).fill(price));

      for (const row of rows) {
        expect(row.simple.signal).toBe('neutral');
        expect(row.exponential.signal).toBe('neutral');
      }
    },
  );

  it('redondea el valor de la media a 6 decimales, sin afectar a la señal', () => {
    // SMA(5) de [1/3, 0, 0, 0, 0] = 0,0666666…; el precio (último cierre, 0) está por debajo.
    const [row] = evaluateMovingAverages([1 / 3, 0, 0, 0, 0]);

    expect(row?.simple.value).toBe(0.066667);
    expect(row?.simple.signal).toBe('sell');
  });

  it('una diferencia real pequeña no es "igual": 1e-6 sobre 100 ya da señal', () => {
    // Cierre 100,000001 con 4 cierres de 100: SMA(5) = 100,0000002; el precio la supera por 8e-7.
    const [row] = evaluateMovingAverages([100, 100, 100, 100, 100.000001]);

    expect(row?.simple.signal).toBe('buy');
  });
});
