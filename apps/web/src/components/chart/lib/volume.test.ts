import { describe, expect, it } from 'vitest';
import { makeCandle } from './test-helpers';
import { hasVolume } from './volume';

describe('hasVolume', () => {
  it('es verdadero si alguna vela tiene volumen', () => {
    expect(hasVolume([makeCandle(1, { volume: 0 }), makeCandle(2, { volume: 10 })])).toBe(true);
  });

  it('es falso si todo el volumen es 0 (divisas, cripto) o no hay velas', () => {
    expect(hasVolume([makeCandle(1, { volume: 0 }), makeCandle(2, { volume: 0 })])).toBe(false);
    expect(hasVolume([])).toBe(false);
  });

  it('ignora los valores que no son números', () => {
    expect(hasVolume([makeCandle(1, { volume: Number.NaN })])).toBe(false);
  });
});
