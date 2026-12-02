import type { OhlcCandle } from './types';

/** Método de cálculo de los puntos pivote. */
export type PivotMethod = 'classic' | 'fibonacci' | 'camarilla' | 'woodie' | 'demark';

/** Los métodos disponibles, en el orden en que se suelen mostrar. */
export const PIVOT_METHODS: readonly PivotMethod[] = [
  'classic',
  'fibonacci',
  'camarilla',
  'woodie',
  'demark',
];

/** Niveles de un punto pivote. DeMark solo calcula `s1`, `pivot` y `r1`. */
export interface PivotLevels {
  s3?: number;
  s2?: number;
  s1: number;
  pivot: number;
  r1: number;
  r2?: number;
  r3?: number;
}

function assertFinite(name: string, value: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} debe ser un número finito (recibido: ${String(value)})`);
  }
}

/**
 * Puntos pivote a partir de la vela ANTERIOR (H, L, C y O): la del día, semana o mes previo.
 *
 * - `classic`: P = (H+L+C)/3; R1 = 2P−L; S1 = 2P−H; R2 = P+(H−L); S2 = P−(H−L); R3 = H+2(P−L);
 *   S3 = L−2(H−P).
 * - `fibonacci`: P = (H+L+C)/3; R/S1 = P ± 0,382(H−L); R/S2 = P ± 0,618(H−L); R/S3 = P ± (H−L).
 * - `camarilla`: P = (H+L+C)/3; R/S1 = C ± (H−L)·1,1/12; R/S2 = C ± (H−L)·1,1/6;
 *   R/S3 = C ± (H−L)·1,1/4.
 * - `woodie`: P = (H+L+2C)/4; resto como `classic`.
 * - `demark`: X = H+2L+C si C<O; 2H+L+C si C>O; H+L+2C si C=O. P = X/4; R1 = X/2−L; S1 = X/2−H.
 *
 * @throws {RangeError} si el método es desconocido o H, L, C (y O en `demark`) no son finitos.
 */
export function pivotPoints(prev: OhlcCandle, method: PivotMethod): PivotLevels {
  if (!PIVOT_METHODS.includes(method)) {
    throw new RangeError(`Método de pivotes desconocido: ${String(method)}`);
  }
  const { high, low, close } = prev;
  assertFinite('high', high);
  assertFinite('low', low);
  assertFinite('close', close);
  const range = high - low;

  switch (method) {
    case 'classic':
      return classicLevels(high, low, (high + low + close) / 3);
    case 'woodie':
      return classicLevels(high, low, (high + low + 2 * close) / 4);
    case 'fibonacci': {
      const pivot = (high + low + close) / 3;
      return {
        s3: pivot - range,
        s2: pivot - 0.618 * range,
        s1: pivot - 0.382 * range,
        pivot,
        r1: pivot + 0.382 * range,
        r2: pivot + 0.618 * range,
        r3: pivot + range,
      };
    }
    case 'camarilla': {
      const pivot = (high + low + close) / 3;
      return {
        s3: close - (range * 1.1) / 4,
        s2: close - (range * 1.1) / 6,
        s1: close - (range * 1.1) / 12,
        pivot,
        r1: close + (range * 1.1) / 12,
        r2: close + (range * 1.1) / 6,
        r3: close + (range * 1.1) / 4,
      };
    }
    case 'demark': {
      const { open } = prev;
      assertFinite('open', open);
      let x: number;
      if (close < open) x = high + 2 * low + close;
      else if (close > open) x = 2 * high + low + close;
      else x = high + low + 2 * close;
      return { s1: x / 2 - high, pivot: x / 4, r1: x / 2 - low };
    }
  }
}

/** Niveles de los métodos clásico y Woodie: solo cambia el pivote. */
function classicLevels(high: number, low: number, pivot: number): PivotLevels {
  const range = high - low;
  return {
    s3: low - 2 * (high - pivot),
    s2: pivot - range,
    s1: 2 * pivot - high,
    pivot,
    r1: 2 * pivot - low,
    r2: pivot + range,
    r3: high + 2 * (pivot - low),
  };
}
