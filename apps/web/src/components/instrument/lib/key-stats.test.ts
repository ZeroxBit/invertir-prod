import { describe, expect, it } from 'vitest';
import { hasPositive, rangePosition } from './key-stats';

describe('rangePosition', () => {
  it('da la posición de 0 a 100 dentro del rango', () => {
    expect(rangePosition(150, 100, 200)).toBe(50);
    expect(rangePosition(100, 100, 200)).toBe(0);
    expect(rangePosition(200, 100, 200)).toBe(100);
    expect(rangePosition(125, 100, 200)).toBe(25);
  });

  it('limita a los extremos si el valor queda fuera', () => {
    expect(rangePosition(250, 100, 200)).toBe(100);
    expect(rangePosition(50, 100, 200)).toBe(0);
  });

  it('un rango sin amplitud deja el valor en el centro', () => {
    expect(rangePosition(100, 100, 100)).toBe(50);
  });

  it('con datos que no son números devuelve null', () => {
    expect(rangePosition(Number.NaN, 1, 2)).toBeNull();
    expect(rangePosition(1, Number.POSITIVE_INFINITY, 2)).toBeNull();
  });
});

describe('hasPositive', () => {
  it('solo es verdadero con un número finito mayor que 0', () => {
    expect(hasPositive(1)).toBe(true);
    expect(hasPositive(0)).toBe(false);
    expect(hasPositive(-5)).toBe(false);
    expect(hasPositive(null)).toBe(false);
    expect(hasPositive(undefined)).toBe(false);
    expect(hasPositive(Number.NaN)).toBe(false);
  });
});
