import type { Candle } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { computePivots } from './pivots';

const candle = (open: number, high: number, low: number, close: number, time = 0): Candle => ({
  time,
  open,
  high,
  low,
  close,
  volume: 1000,
});

/** La vela cerrada (penúltima) y una última vela en curso con valores absurdos para detectar si se usa. */
const CLOSED = candle(95, 110, 90, 104);
const IN_PROGRESS = candle(500, 900, 400, 600);
const row = (method: string, candles = [CLOSED, IN_PROGRESS]) =>
  computePivots(candles).find((pivot) => pivot.method === method);

describe('computePivots', () => {
  it('devuelve los cinco métodos en orden, con su nombre en español', () => {
    const rows = computePivots([CLOSED, IN_PROGRESS]);

    expect(rows.map((pivot) => pivot.method)).toEqual([
      'classic',
      'fibonacci',
      'camarilla',
      'woodie',
      'demark',
    ]);
    expect(rows.map((pivot) => pivot.label)).toEqual([
      'Clásico',
      'Fibonacci',
      'Camarilla',
      'Woodie',
      'DeMark',
    ]);
  });

  it('usa la PENÚLTIMA vela (la última cerrada) y no la última, que está en curso', () => {
    // H=110, L=90, C=104: P = 304/3. Con la última (900/400/600) saldría P = 633,33.
    expect(row('classic')?.pivot).toBeCloseTo(304 / 3, 6);
    expect(row('classic')?.r1).toBeCloseTo(2 * (304 / 3) - 90, 6);
  });

  it('con más velas sigue usando la penúltima', () => {
    const rows = computePivots([
      candle(1, 2, 0.5, 1.5),
      candle(10, 20, 5, 15),
      CLOSED,
      IN_PROGRESS,
    ]);

    expect(rows.find((pivot) => pivot.method === 'classic')?.pivot).toBeCloseTo(304 / 3, 6);
  });

  it('clásico: P=(H+L+C)/3, R1=2P−L, S1=2P−H, R2=P+(H−L), S2=P−(H−L), R3=H+2(P−L), S3=L−2(H−P)', () => {
    const p = 304 / 3;
    const classic = row('classic');

    expect(classic).toMatchObject({ method: 'classic', label: 'Clásico' });
    expect(classic?.pivot).toBeCloseTo(p, 5);
    expect(classic?.r1).toBeCloseTo(2 * p - 90, 5);
    expect(classic?.s1).toBeCloseTo(2 * p - 110, 5);
    expect(classic?.r2).toBeCloseTo(p + 20, 5);
    expect(classic?.s2).toBeCloseTo(p - 20, 5);
    expect(classic?.r3).toBeCloseTo(110 + 2 * (p - 90), 5);
    expect(classic?.s3).toBeCloseTo(90 - 2 * (110 - p), 5);
  });

  it('Fibonacci: P ± 0,382, 0,618 y 1,000 del rango', () => {
    const p = 304 / 3;
    const fibonacci = row('fibonacci');

    expect(fibonacci?.pivot).toBeCloseTo(p, 5);
    expect(fibonacci?.r1).toBeCloseTo(p + 0.382 * 20, 5);
    expect(fibonacci?.s1).toBeCloseTo(p - 0.382 * 20, 5);
    expect(fibonacci?.r2).toBeCloseTo(p + 0.618 * 20, 5);
    expect(fibonacci?.s2).toBeCloseTo(p - 0.618 * 20, 5);
    expect(fibonacci?.r3).toBeCloseTo(p + 20, 5);
    expect(fibonacci?.s3).toBeCloseTo(p - 20, 5);
  });

  it('Camarilla: C ± rango·1,1/12, /6 y /4', () => {
    const camarilla = row('camarilla');

    expect(camarilla?.pivot).toBeCloseTo(304 / 3, 5);
    expect(camarilla?.r1).toBeCloseTo(104 + (20 * 1.1) / 12, 5);
    expect(camarilla?.s1).toBeCloseTo(104 - (20 * 1.1) / 12, 5);
    expect(camarilla?.r2).toBeCloseTo(104 + (20 * 1.1) / 6, 5);
    expect(camarilla?.s2).toBeCloseTo(104 - (20 * 1.1) / 6, 5);
    expect(camarilla?.r3).toBeCloseTo(104 + (20 * 1.1) / 4, 5);
    expect(camarilla?.s3).toBeCloseTo(104 - (20 * 1.1) / 4, 5);
  });

  it('Woodie: P=(H+L+2C)/4 y el resto como el clásico', () => {
    const p = (110 + 90 + 2 * 104) / 4;
    const woodie = row('woodie');

    expect(woodie?.pivot).toBeCloseTo(p, 5);
    expect(woodie?.r1).toBeCloseTo(2 * p - 90, 5);
    expect(woodie?.s1).toBeCloseTo(2 * p - 110, 5);
    expect(woodie?.r2).toBeCloseTo(p + 20, 5);
    expect(woodie?.s3).toBeCloseTo(90 - 2 * (110 - p), 5);
  });

  describe('DeMark: solo s1, pivot y r1, con X según el cierre y la apertura', () => {
    it('cierre > apertura: X = 2H+L+C', () => {
      const x = 2 * 110 + 90 + 104;
      const demark = row('demark');

      expect(demark).toMatchObject({ method: 'demark', label: 'DeMark' });
      expect(demark?.pivot).toBeCloseTo(x / 4, 5);
      expect(demark?.r1).toBeCloseTo(x / 2 - 90, 5);
      expect(demark?.s1).toBeCloseTo(x / 2 - 110, 5);
      for (const key of ['s2', 's3', 'r2', 'r3']) {
        expect(demark).not.toHaveProperty(key);
      }
    });

    it('cierre < apertura: X = H+2L+C', () => {
      const x = 110 + 2 * 90 + 100;
      const demark = row('demark', [candle(105, 110, 90, 100), IN_PROGRESS]);

      expect(demark?.pivot).toBeCloseTo(x / 4, 5);
      expect(demark?.r1).toBeCloseTo(x / 2 - 90, 5);
    });

    it('cierre = apertura: X = H+L+2C', () => {
      const x = 110 + 90 + 2 * 100;
      const demark = row('demark', [candle(100, 110, 90, 100), IN_PROGRESS]);

      expect(demark?.pivot).toBeCloseTo(x / 4, 5);
      expect(demark?.s1).toBeCloseTo(x / 2 - 110, 5);
    });
  });

  it('los demás métodos incluyen sus tres soportes y resistencias', () => {
    for (const method of ['classic', 'fibonacci', 'camarilla', 'woodie']) {
      const pivot = row(method);
      for (const key of ['s3', 's2', 's1', 'pivot', 'r1', 'r2', 'r3'] as const) {
        expect(pivot?.[key]).toBeTypeOf('number');
      }
    }
  });

  it('redondea a 6 decimales solo en la respuesta', () => {
    // P = 304/3 = 101,333333…
    expect(row('classic')?.pivot).toBe(101.333333);
  });

  it('con una divisa conserva los decimales del precio', () => {
    const forex = computePivots([candle(1.0801, 1.0855, 1.0792, 1.0833), IN_PROGRESS]);

    expect(forex[0]?.pivot).toBeCloseTo((1.0855 + 1.0792 + 1.0833) / 3, 6);
  });

  it('con menos de 2 velas no hay vela cerrada: lista vacía', () => {
    expect(computePivots([])).toEqual([]);
    expect(computePivots([CLOSED])).toEqual([]);
  });

  it('con exactamente 2 velas usa la primera', () => {
    expect(computePivots([CLOSED, IN_PROGRESS])).toHaveLength(5);
  });

  it('si la vela cerrada tiene precios no válidos devuelve lista vacía, sin lanzar', () => {
    expect(computePivots([candle(95, Number.NaN, 90, 104), IN_PROGRESS])).toEqual([]);
    expect(computePivots([candle(95, 110, 90, Number.POSITIVE_INFINITY), IN_PROGRESS])).toEqual([]);
  });

  it('con una vela plana todos los niveles coinciden con el precio', () => {
    for (const pivot of computePivots([candle(100, 100, 100, 100), IN_PROGRESS])) {
      expect(pivot.pivot).toBe(100);
      expect(pivot.s1).toBe(100);
      expect(pivot.r1).toBe(100);
    }
  });
});
