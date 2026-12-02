import type { Signal } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { STRONG_THRESHOLD, WEAK_THRESHOLD, signalFromScore, tally } from './tally';

/** `buys` compras, `sells` ventas y `neutrals` neutrales. */
const signals = (buys: number, sells: number, neutrals: number): Signal[] => [
  ...Array<Signal>(buys).fill('buy'),
  ...Array<Signal>(sells).fill('sell'),
  ...Array<Signal>(neutrals).fill('neutral'),
];

describe('signalFromScore: umbrales exactos', () => {
  it('los umbrales son 0,1 y 0,5', () => {
    expect(WEAK_THRESHOLD).toBe(0.1);
    expect(STRONG_THRESHOLD).toBe(0.5);
  });

  it.each([
    [1, 'strong_buy'],
    [0.5, 'strong_buy'],
    [0.4999999, 'buy'],
    [0.1, 'buy'],
    [0.0999999, 'neutral'],
    [0, 'neutral'],
    [-0.0999999, 'neutral'],
    [-0.1, 'sell'],
    [-0.4999999, 'sell'],
    [-0.5, 'strong_sell'],
    [-1, 'strong_sell'],
  ] as const)('la puntuación %s es %s', (score, expected) => {
    expect(signalFromScore(score)).toBe(expected);
  });
});

describe('tally', () => {
  it('cuenta compras, ventas y neutrales', () => {
    expect(tally(signals(3, 2, 5))).toMatchObject({ buy: 3, sell: 2, neutral: 5 });
  });

  it('puntuación = (compras − ventas) / señales válidas', () => {
    expect(tally(signals(3, 1, 4)).score).toBe(0.25);
    expect(tally(signals(0, 3, 1)).score).toBe(-0.75);
  });

  it('1 compra de 10 señales es exactamente 0,1: Compra (no Neutral)', () => {
    const result = tally(signals(1, 0, 9));

    expect(result.score).toBe(0.1);
    expect(result.signal).toBe('buy');
  });

  it('1 venta de 10 señales es exactamente −0,1: Venta', () => {
    const result = tally(signals(0, 1, 9));

    expect(result.score).toBe(-0.1);
    expect(result.signal).toBe('sell');
  });

  it('5 compras de 10 señales es exactamente 0,5: Compra fuerte', () => {
    const result = tally(signals(5, 0, 5));

    expect(result.score).toBe(0.5);
    expect(result.signal).toBe('strong_buy');
  });

  it('5 ventas de 10 señales es exactamente −0,5: Venta fuerte', () => {
    const result = tally(signals(0, 5, 5));

    expect(result.score).toBe(-0.5);
    expect(result.signal).toBe('strong_sell');
  });

  it('un punto por debajo de cada umbral se queda en el escalón anterior', () => {
    // 1 de 11 = 0,0909 < 0,1; 4 de 9 = 0,444 < 0,5
    expect(tally(signals(1, 0, 10)).signal).toBe('neutral');
    expect(tally(signals(4, 0, 5)).signal).toBe('buy');
    expect(tally(signals(0, 1, 10)).signal).toBe('neutral');
    expect(tally(signals(0, 4, 5)).signal).toBe('sell');
  });

  it('la compra y la venta empatadas dan Neutral', () => {
    expect(tally(signals(4, 4, 3))).toMatchObject({ signal: 'neutral', score: 0 });
  });

  it('las señales fuertes cuentan como compra y venta', () => {
    expect(tally(['strong_buy', 'buy', 'strong_sell', 'neutral'])).toMatchObject({
      buy: 2,
      sell: 1,
      neutral: 1,
      score: 0.25,
    });
  });

  it('las señales null (sin datos o sin señal) no cuentan', () => {
    const result = tally(['buy', null, 'sell', null, 'buy']);

    expect(result).toMatchObject({ buy: 2, sell: 1, neutral: 0 });
    expect(result.score).toBeCloseTo(1 / 3, 4);
  });

  it('con todo null (o sin señales) la puntuación es 0 y la señal Neutral', () => {
    expect(tally([null, null])).toEqual({
      signal: 'neutral',
      score: 0,
      buy: 0,
      sell: 0,
      neutral: 0,
    });
    expect(tally([])).toEqual({ signal: 'neutral', score: 0, buy: 0, sell: 0, neutral: 0 });
  });

  it('la señal sale de la puntuación sin redondear, aunque el valor devuelto se redondee', () => {
    // 99 compras de 990 señales (+ 891 neutrales): 0,1 exacto; con ruido de redondeo seguiría siendo ≥ 0,1.
    expect(tally(signals(99, 0, 891)).signal).toBe('buy');
    // 1/3 se devuelve redondeado a 4 decimales.
    expect(tally(signals(1, 0, 2)).score).toBe(0.3333);
  });
});
