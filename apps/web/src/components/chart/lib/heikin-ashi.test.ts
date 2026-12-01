import { describe, expect, it } from 'vitest';
import { heikinAshi, heikinAshiNext } from './heikin-ashi';
import { makeCandle } from './test-helpers';

const CANDLES = [
  makeCandle(1, { open: 10, high: 12, low: 9, close: 11, volume: 5 }),
  makeCandle(2, { open: 11, high: 14, low: 10.5, close: 13, volume: 6 }),
  makeCandle(3, { open: 13, high: 13.5, low: 11, close: 11.5, volume: 7 }),
];

describe('heikinAshi', () => {
  it('calcula las velas con las fórmulas de Heikin-Ashi (valores a mano)', () => {
    expect(heikinAshi(CANDLES)).toEqual([
      // cierre (10+12+9+11)/4; apertura (10+11)/2 al ser la primera
      { time: 1, open: 10.5, high: 12, low: 9, close: 10.5, volume: 5 },
      // cierre (11+14+10.5+13)/4; apertura (10.5+10.5)/2
      { time: 2, open: 10.5, high: 14, low: 10.5, close: 12.125, volume: 6 },
      // cierre (13+13.5+11+11.5)/4; apertura (10.5+12.125)/2
      { time: 3, open: 11.3125, high: 13.5, low: 11, close: 12.25, volume: 7 },
    ]);
  });

  it('el máximo y el mínimo incluyen la apertura y el cierre de la vela HA', () => {
    // Vela real casi plana pero con la apertura HA muy por encima del máximo real.
    const [, second] = heikinAshi([
      makeCandle(1, { open: 50, high: 60, low: 40, close: 58 }),
      makeCandle(2, { open: 20, high: 21, low: 19, close: 20 }),
    ]);
    // la primera HA abre en (50+58)/2 = 54 y cierra en 52: la segunda abre en 53, sobre su máximo real (21)
    expect(second?.open).toBe(53);
    expect(second?.high).toBe(53);
    expect(second?.low).toBe(19);
  });

  it('devuelve una lista vacía sin velas y no modifica la entrada', () => {
    expect(heikinAshi([])).toEqual([]);
    const copy = structuredClone(CANDLES);
    heikinAshi(CANDLES);
    expect(CANDLES).toEqual(copy);
  });

  it('heikinAshiNext con la HA anterior da lo mismo que recalcular la serie entera', () => {
    const all = heikinAshi(CANDLES);
    const last = heikinAshiNext(all[1], CANDLES[2]!);
    expect(last).toEqual(all[2]);
    expect(heikinAshiNext(undefined, CANDLES[0]!)).toEqual(all[0]);
  });
});
