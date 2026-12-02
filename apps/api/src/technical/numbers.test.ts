import { describe, expect, it } from 'vitest';

import { EQUALITY_TOLERANCE, compare, roundTo } from './numbers';

describe('compare', () => {
  it.each([
    [2, 1, 1],
    [1, 2, -1],
    [1, 1, 0],
    [-1, -2, 1],
    [0, 0, 0],
  ] as const)('compare(%s, %s) = %s', (a, b, expected) => {
    expect(compare(a, b)).toBe(expected);
  });

  it('trata como iguales los números que difieren por ruido de coma flotante', () => {
    expect(compare(0.1 + 0.2, 0.3)).toBe(0);
    expect(compare(100.1 * 3, 300.3)).toBe(0);
    expect(compare(91_234.56789 + 1e-10, 91_234.56789)).toBe(0);
  });

  it('una diferencia mayor que la tolerancia relativa ya cuenta', () => {
    expect(compare(100, 100 * (1 + 10 * EQUALITY_TOLERANCE))).toBe(-1);
    expect(compare(100.000001, 100)).toBe(1);
  });

  it('la tolerancia se mide con la escala indicada', () => {
    // Con escala 1e6 una diferencia de 1e-4 es ruido; con la escala por defecto no.
    expect(compare(1e-4, 0, 1e6)).toBe(0);
    expect(compare(1e-4, 0)).toBe(1);
  });
});

describe('roundTo', () => {
  it('redondea a los decimales indicados', () => {
    expect(roundTo(55.123456789, 4)).toBe(55.1235);
    expect(roundTo(0.000123456789, 6)).toBe(0.000123);
    expect(roundTo(101.3333333333, 6)).toBe(101.333333);
  });

  it('redondea hacia arriba la mitad, también la que en binario queda justo por debajo', () => {
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(-1.005, 2)).toBe(-1.01);
  });

  it('conserva null', () => {
    expect(roundTo(null, 4)).toBeNull();
  });

  it('nunca devuelve -0', () => {
    expect(Object.is(roundTo(-1e-12, 6), 0)).toBe(true);
    expect(Object.is(roundTo(0, 4), 0)).toBe(true);
  });

  it('no cambia un valor que ya tiene menos decimales', () => {
    expect(roundTo(1.0842, 6)).toBe(1.0842);
    expect(roundTo(91_234.5, 6)).toBe(91_234.5);
  });
});
