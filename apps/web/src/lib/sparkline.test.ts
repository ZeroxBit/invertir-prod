import { describe, expect, it } from 'vitest';
import { buildSparklineGeometry } from './sparkline';

const size = { width: 100, height: 20, padding: 0 };

describe('buildSparklineGeometry', () => {
  it('lleva el mínimo abajo y el máximo arriba (el eje Y de SVG va hacia abajo)', () => {
    const geometry = buildSparklineGeometry([1, 3, 2], size);

    expect(geometry?.line).toBe('M0 20 L50 0 L100 10');
    expect(geometry).toMatchObject({ min: 1, max: 3 });
  });

  it('cierra el área hasta la base', () => {
    expect(buildSparklineGeometry([1, 2], size)?.area).toBe('M0 20 L100 0 L100 20 L0 20 Z');
  });

  it('dibuja una serie constante como una línea a media altura', () => {
    expect(buildSparklineGeometry([5, 5, 5], size)?.line).toBe('M0 10 L50 10 L100 10');
  });

  it('descarta los valores no finitos y exige al menos 2 puntos', () => {
    expect(buildSparklineGeometry([1, Number.NaN, 3], size)?.line).toBe('M0 20 L100 0');
    expect(buildSparklineGeometry([1], size)).toBeNull();
    expect(buildSparklineGeometry([], size)).toBeNull();
  });

  it('respeta el margen interior', () => {
    const geometry = buildSparklineGeometry([1, 2], { width: 100, height: 20, padding: 2 });

    expect(geometry?.line).toBe('M2 18 L98 2');
  });
});
