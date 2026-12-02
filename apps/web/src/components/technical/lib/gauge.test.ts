import { describe, expect, it } from 'vitest';
import {
  GAUGE_ZONES,
  NEEDLE_MAX_ANGLE,
  ZONE_OPACITY,
  arcPath,
  needleAngle,
  polarPoint,
} from './gauge';

describe('needleAngle', () => {
  it.each([
    [-1, -90],
    [0, 0],
    [1, 90],
    [0.1, 9],
    [0.5, 45],
    [-0.5, -45],
    [-0.1, -9],
    [0.62, 55.8],
  ])('la puntuación %s apunta a %s°', (score, angle) => {
    expect(needleAngle(score)).toBeCloseTo(angle, 10);
  });

  it('recorta las puntuaciones fuera de rango y trata las no numéricas como 0', () => {
    expect(needleAngle(3)).toBe(NEEDLE_MAX_ANGLE);
    expect(needleAngle(-7)).toBe(-NEEDLE_MAX_ANGLE);
    expect(needleAngle(Number.NaN)).toBe(0);
    expect(needleAngle(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('GAUGE_ZONES', () => {
  it('son 5 zonas contiguas de -1 a 1, de venta fuerte a compra fuerte', () => {
    expect(GAUGE_ZONES.map((zone) => zone.signal)).toEqual([
      'strong_sell',
      'sell',
      'neutral',
      'buy',
      'strong_buy',
    ]);
    expect(GAUGE_ZONES[0]?.from).toBe(-1);
    expect(GAUGE_ZONES.at(-1)?.to).toBe(1);
    GAUGE_ZONES.slice(1).forEach((zone, index) => {
      expect(zone.from).toBe(GAUGE_ZONES[index]?.to);
    });
  });

  it('usan los límites de las reglas del resumen (±0.1 y ±0.5)', () => {
    expect(GAUGE_ZONES.map((zone) => zone.from)).toEqual([-1, -0.5, -0.1, 0.1, 0.5]);
  });

  it('la aguja cae siempre en la zona de la señal que corresponde a la puntuación', () => {
    // Reglas del plan: ≥0.5 compra fuerte, ≥0.1 compra, ≤-0.5 venta fuerte, ≤-0.1 venta.
    const signalOf = (score: number) =>
      score >= 0.5
        ? 'strong_buy'
        : score >= 0.1
          ? 'buy'
          : score <= -0.5
            ? 'strong_sell'
            : score <= -0.1
              ? 'sell'
              : 'neutral';
    for (const score of [-0.95, -0.7, -0.3, -0.12, -0.05, 0, 0.05, 0.12, 0.3, 0.7, 0.95]) {
      const zone = GAUGE_ZONES.find((z) => score > z.from && score < z.to);
      expect(zone?.signal, `puntuación ${score}`).toBe(signalOf(score));
    }
  });

  it('las zonas "fuertes" son más intensas que las normales y el neutral el más apagado', () => {
    expect(ZONE_OPACITY.strong_buy).toBeGreaterThan(ZONE_OPACITY.buy);
    expect(ZONE_OPACITY.strong_sell).toBeGreaterThan(ZONE_OPACITY.sell);
    expect(ZONE_OPACITY.neutral).toBeLessThan(ZONE_OPACITY.buy);
  });
});

describe('geometría', () => {
  it('polarPoint mide los grados desde la vertical hacia la derecha', () => {
    expect(polarPoint(100, 100, 50, 0)).toEqual({ x: 100, y: 50 });
    expect(polarPoint(100, 100, 50, 90)).toEqual({ x: 150, y: 100 });
    expect(polarPoint(100, 100, 50, -90)).toEqual({ x: 50, y: 100 });
  });

  it('arcPath dibuja un arco en sentido horario de un ángulo a otro', () => {
    expect(arcPath(100, 100, 50, -90, 90)).toBe('M 50 100 A 50 50 0 0 1 150 100');
  });
});
