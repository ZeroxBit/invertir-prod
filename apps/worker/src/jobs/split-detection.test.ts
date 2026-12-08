import type { Candle } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { SPLIT_MIN_SESSIONS, canHaveSplit, comparedSessions, detectSplit } from './split-detection';

const DAY = 86_400;
const START = 1_790_000_000;

/** Velas diarias con estos cierres, una por día. */
function candles(closes: number[]): Candle[] {
  return closes.map((close, i) => ({
    time: START + i * DAY,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  }));
}

/** Lo guardado: los mismos días con cierres `factor(i)` veces los nuevos. */
function stored(fetched: Candle[], factor: (index: number) => number): Map<number, number> {
  return new Map(fetched.map((c, i) => [c.time, c.close * factor(i)]));
}

const CLOSES = [100, 102, 99, 101, 103, 98, 100, 104, 105, 107];

describe('detectSplit', () => {
  it('con un split 4 a 1 (lo guardado vale 4 veces) devuelve el cociente y las sesiones comparadas', () => {
    const fetched = candles(CLOSES);

    const result = detectSplit(
      stored(fetched, () => 4),
      fetched,
    );

    expect(result?.ratio).toBeCloseTo(4, 10);
    // 10 velas, sin la última.
    expect(result?.sessions).toBe(9);
  });

  it('detecta un split inverso (1 a 10: lo guardado vale 0,1 veces)', () => {
    const fetched = candles(CLOSES);

    expect(
      detectSplit(
        stored(fetched, () => 0.1),
        fetched,
      )?.ratio,
    ).toBeCloseTo(0.1, 10);
  });

  it('un 3 a 2 (cociente 1,5) y un 5 a 4 (1,25) se detectan; un 7 a 6 (1,167) también', () => {
    const fetched = candles(CLOSES);
    for (const factor of [1.5, 1.25, 7 / 6]) {
      expect(
        detectSplit(
          stored(fetched, () => factor),
          fetched,
        ),
      ).toBeDefined();
    }
  });

  it('tolera redondeos: el cociente puede variar ±2 % entre sesiones', () => {
    const fetched = candles(CLOSES);

    const result = detectSplit(
      stored(fetched, (i) => 4 * (1 + (i % 2 === 0 ? 0.015 : -0.015))),
      fetched,
    );

    expect(result?.ratio).toBeCloseTo(4, 0);
  });

  it('si el cociente no es el mismo en todas las sesiones no es un split', () => {
    const fetched = candles(CLOSES);

    // Una sola sesión con otro cociente (un 5 % de diferencia).
    expect(
      detectSplit(
        stored(fetched, (i) => (i === 3 ? 4.4 : 4)),
        fetched,
      ),
    ).toBeUndefined();
    // Cociente que va derivando.
    expect(
      detectSplit(
        stored(fetched, (i) => 2 + i * 0.3),
        fetched,
      ),
    ).toBeUndefined();
  });

  it('un movimiento fuerte normal no es un split: lo guardado coincide y el cociente es 1', () => {
    // Una caída del 40 % entre dos sesiones, pero las velas guardadas son las mismas.
    const fetched = candles([100, 101, 99, 100, 60, 61, 59, 60, 62, 63]);

    expect(
      detectSplit(
        stored(fetched, () => 1),
        fetched,
      ),
    ).toBeUndefined();
  });

  it('un desajuste de hasta el 15 % (revisión de datos) no es un split', () => {
    const fetched = candles(CLOSES);

    expect(
      detectSplit(
        stored(fetched, () => 1.14),
        fetched,
      ),
    ).toBeUndefined();
    expect(
      detectSplit(
        stored(fetched, () => 0.86),
        fetched,
      ),
    ).toBeUndefined();
    expect(
      detectSplit(
        stored(fetched, () => 1.16),
        fetched,
      ),
    ).toBeDefined();
  });

  it('no mira la última sesión (puede ser provisional)', () => {
    const fetched = candles(CLOSES);
    const old = stored(fetched, () => 1);
    old.set(fetched[9]?.time ?? 0, 4 * (fetched[9]?.close ?? 1));

    expect(detectSplit(old, fetched)).toBeUndefined();
  });

  it('con menos sesiones coincidentes de las necesarias no concluye nada', () => {
    const fetched = candles(CLOSES);
    const few = new Map(
      fetched.slice(0, SPLIT_MIN_SESSIONS - 1).map((c) => [c.time, c.close * 4] as const),
    );

    expect(detectSplit(few, fetched)).toBeUndefined();
    expect(detectSplit(new Map(), fetched)).toBeUndefined();
    expect(
      detectSplit(
        stored(fetched, () => 4),
        [],
      ),
    ).toBeUndefined();
  });

  it('solo cuenta las sesiones que coinciden: las que faltan en lo guardado se ignoran', () => {
    const fetched = candles(CLOSES);
    const partial = stored(fetched, () => 4);
    for (const index of [0, 1, 2, 3, 4]) partial.delete(fetched[index]?.time ?? 0);

    const result = detectSplit(partial, fetched);

    expect(result?.sessions).toBe(4);
  });

  it('ignora cierres no válidos (cero o negativos)', () => {
    const fetched = candles([0, 0, 0, 0, 0, 0, 0, 0, 0, 5]);

    expect(
      detectSplit(
        stored(fetched, () => 4),
        fetched,
      ),
    ).toBeUndefined();
  });

  it('no depende del orden de las velas', () => {
    const fetched = candles(CLOSES);

    expect(
      detectSplit(
        stored(fetched, () => 4),
        [...fetched].reverse(),
      )?.sessions,
    ).toBe(9);
  });
});

describe('comparedSessions', () => {
  it('devuelve todas las sesiones menos la última', () => {
    const fetched = candles([1, 2, 3, 4]);

    expect(comparedSessions([...fetched].reverse())).toEqual(
      fetched.slice(0, 3).map((c) => c.time),
    );
    expect(comparedSessions([])).toEqual([]);
  });
});

describe('canHaveSplit', () => {
  it('solo las acciones y los ETF pueden tener un split', () => {
    expect(canHaveSplit('stock')).toBe(true);
    expect(canHaveSplit('etf')).toBe(true);
    for (const type of ['forex', 'crypto', 'index', 'commodity', 'bond'] as const) {
      expect(canHaveSplit(type)).toBe(false);
    }
  });
});
