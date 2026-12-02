import { describe, expect, it } from 'vitest';

import { PIVOT_METHODS, pivotPoints, type PivotLevels } from '../src';
import { random } from './helpers';

/**
 * Vela anterior: H = 120, L = 100, C = 105, O = 110 (rango 20). Cada nivel se calculó a mano
 * con las fórmulas de la documentación.
 */
const prev = { open: 110, high: 120, low: 100, close: 105 };
const P = 325 / 3; // (120 + 100 + 105) / 3

function expectLevels(actual: PivotLevels, expected: PivotLevels): void {
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) {
    expect(actual[key as keyof PivotLevels], key).toBeCloseTo(value, 9);
  }
}

describe('pivotPoints: ejemplos calculados a mano', () => {
  it('clásico', () => {
    // R1 = 2P−L = 116,667; S1 = 2P−H = 96,667; R2 = P+20; S2 = P−20;
    // R3 = H+2(P−L) = 136,667; S3 = L−2(H−P) = 76,667
    expectLevels(pivotPoints(prev, 'classic'), {
      s3: 230 / 3,
      s2: P - 20,
      s1: 290 / 3,
      pivot: P,
      r1: 350 / 3,
      r2: P + 20,
      r3: 410 / 3,
    });
  });

  it('Fibonacci', () => {
    expectLevels(pivotPoints(prev, 'fibonacci'), {
      s3: P - 20,
      s2: P - 12.36,
      s1: P - 7.64,
      pivot: P,
      r1: P + 7.64,
      r2: P + 12.36,
      r3: P + 20,
    });
  });

  it('Camarilla (centrada en el cierre; 1,1 · rango = 22)', () => {
    expectLevels(pivotPoints(prev, 'camarilla'), {
      s3: 105 - 5.5,
      s2: 105 - 22 / 6,
      s1: 105 - 22 / 12,
      pivot: P,
      r1: 105 + 22 / 12,
      r2: 105 + 22 / 6,
      r3: 105 + 5.5,
    });
  });

  it('Woodie: P = (H+L+2C)/4 = 107,5', () => {
    // R1 = 215−100 = 115; S1 = 215−120 = 95; R2 = 127,5; S2 = 87,5;
    // R3 = H+2(P−L) = 135; S3 = L−2(H−P) = 75
    expectLevels(pivotPoints(prev, 'woodie'), {
      s3: 75,
      s2: 87.5,
      s1: 95,
      pivot: 107.5,
      r1: 115,
      r2: 127.5,
      r3: 135,
    });
  });

  it('DeMark, rama C < O: X = H + 2L + C = 425', () => {
    // P = 106,25; R1 = X/2−L = 112,5; S1 = X/2−H = 92,5
    expectLevels(pivotPoints({ ...prev, open: 110, close: 105 }, 'demark'), {
      s1: 92.5,
      pivot: 106.25,
      r1: 112.5,
    });
  });

  it('DeMark, rama C > O: X = 2H + L + C = 445', () => {
    // P = 111,25; R1 = 222,5−100 = 122,5; S1 = 222,5−120 = 102,5
    expectLevels(pivotPoints({ ...prev, open: 100, close: 105 }, 'demark'), {
      s1: 102.5,
      pivot: 111.25,
      r1: 122.5,
    });
  });

  it('DeMark, rama C = O: X = H + L + 2C = 430', () => {
    // P = 107,5; R1 = 215−100 = 115; S1 = 215−120 = 95
    expectLevels(pivotPoints({ ...prev, open: 105, close: 105 }, 'demark'), {
      s1: 95,
      pivot: 107.5,
      r1: 115,
    });
  });

  it('DeMark solo devuelve S1, pivote y R1; los demás métodos, los siete niveles', () => {
    expect(Object.keys(pivotPoints(prev, 'demark')).sort()).toEqual(['pivot', 'r1', 's1']);
    for (const method of PIVOT_METHODS.filter((m) => m !== 'demark')) {
      expect(Object.keys(pivotPoints(prev, method)).sort(), method).toEqual([
        'pivot',
        'r1',
        'r2',
        'r3',
        's1',
        's2',
        's3',
      ]);
    }
  });

  it('el pivote clásico, el de Fibonacci y el de Camarilla coinciden: (H+L+C)/3', () => {
    for (const method of ['classic', 'fibonacci', 'camarilla'] as const) {
      expect(pivotPoints(prev, method).pivot).toBeCloseTo(P, 12);
    }
  });

  it('una vela sin rango (H = L = C) colapsa todos los niveles en el precio', () => {
    const flat = { open: 50, high: 50, low: 50, close: 50 };
    for (const method of PIVOT_METHODS) {
      for (const [key, value] of Object.entries(pivotPoints(flat, method))) {
        expect(value, `${method}.${key}`).toBeCloseTo(50, 12);
      }
    }
  });
});

describe('pivotPoints: propiedades y validación', () => {
  it('los niveles están ordenados para cualquier vela con L <= C <= H', () => {
    const next = random(7);
    for (let i = 0; i < 500; i++) {
      const low = 10 + next() * 100;
      const high = low + next() * 50;
      const close = low + next() * (high - low);
      const open = low + next() * (high - low);
      const candle = { open, high, low, close };
      for (const method of ['classic', 'fibonacci', 'woodie'] as const) {
        const l = pivotPoints(candle, method);
        const sorted = [l.s3, l.s2, l.s1, l.pivot, l.r1, l.r2, l.r3] as number[];
        expect(sorted, method).toEqual([...sorted].sort((a, b) => a - b));
      }
      const c = pivotPoints(candle, 'camarilla');
      const camarilla = [c.s3, c.s2, c.s1, c.r1, c.r2, c.r3] as number[];
      expect(camarilla).toEqual([...camarilla].sort((a, b) => a - b));
      const d = pivotPoints(candle, 'demark');
      expect(d.s1).toBeLessThanOrEqual(d.r1);
    }
  });

  it('no modifica la vela de entrada', () => {
    const frozen = Object.freeze({ open: 110, high: 120, low: 100, close: 105 });
    expect(() => pivotPoints(frozen, 'classic')).not.toThrow();
  });

  it('rechaza un método desconocido', () => {
    expect(() => pivotPoints(prev, 'otro' as never)).toThrow(RangeError);
    expect(() => pivotPoints(prev, 'otro' as never)).toThrow(/otro/);
  });

  it('rechaza valores no finitos en H, L o C (y en O solo para DeMark)', () => {
    for (const field of ['high', 'low', 'close'] as const) {
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => pivotPoints({ ...prev, [field]: bad }, 'classic')).toThrow(RangeError);
        expect(() => pivotPoints({ ...prev, [field]: bad }, 'classic')).toThrow(field);
      }
    }
    expect(() => pivotPoints({ ...prev, open: Number.NaN }, 'demark')).toThrow(/open/);
    expect(() => pivotPoints({ ...prev, open: Number.NaN }, 'classic')).not.toThrow();
  });
});
