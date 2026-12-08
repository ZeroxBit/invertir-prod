import { describe, expect, it } from 'vitest';
import {
  definedRuns,
  indexAtPosition,
  labelStep,
  linearScale,
  niceScale,
  stackExtent,
} from './scales';

describe('niceScale', () => {
  it('redondea el dominio a un paso de 1, 2 o 5 por una potencia de 10', () => {
    expect(niceScale(0, 97)).toMatchObject({ min: 0, max: 100, step: 20 });
    expect(niceScale(0, 97).ticks).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceScale(0, 3.2).ticks).toEqual([0, 1, 2, 3, 4]);
  });

  it('siempre incluye el cero', () => {
    expect(niceScale(40, 90).min).toBe(0);
    expect(niceScale(-90, -40).max).toBe(0);
  });

  it('admite valores negativos: el dominio cruza el cero y hay marca en el cero', () => {
    const scale = niceScale(-30, 100);

    expect(scale.min).toBeLessThanOrEqual(-30);
    expect(scale.max).toBeGreaterThanOrEqual(100);
    expect(scale.ticks).toContain(0);
    expect(scale.ticks[0]).toBe(scale.min);
    expect(scale.ticks.at(-1)).toBe(scale.max);
  });

  it('sin datos (todo cero) da un dominio utilizable', () => {
    const scale = niceScale(0, 0);

    expect(scale.max).toBeGreaterThan(scale.min);
    expect(scale.ticks.length).toBeGreaterThan(1);
  });

  it('funciona con números muy pequeños (fracciones) y muy grandes (miles de millones)', () => {
    expect(niceScale(0, 0.0123).ticks.at(-1)).toBeCloseTo(0.015, 6);
    expect(niceScale(0, 394_000_000_000).max).toBe(400_000_000_000);
  });

  it('los ticks no acumulan errores de coma flotante', () => {
    for (const tick of niceScale(0, 0.7, 8).ticks) {
      expect(String(tick).length).toBeLessThan(8);
    }
  });
});

describe('linearScale', () => {
  it('lleva un dominio a un rango, también al revés (eje Y del SVG)', () => {
    const y = linearScale([0, 100], [200, 0]);

    expect(y(0)).toBe(200);
    expect(y(100)).toBe(0);
    expect(y(25)).toBe(150);
  });

  it('con un dominio vacío no divide entre cero', () => {
    expect(linearScale([5, 5], [10, 20])(5)).toBe(10);
  });
});

describe('definedRuns', () => {
  it('parte la serie en tramos separados por los huecos', () => {
    expect(definedRuns([1, 2, null, 4, null, null, 7, 8, 9])).toEqual([
      [
        { index: 0, value: 1 },
        { index: 1, value: 2 },
      ],
      [{ index: 3, value: 4 }],
      [
        { index: 6, value: 7 },
        { index: 7, value: 8 },
        { index: 8, value: 9 },
      ],
    ]);
  });

  it('un cero es un dato, no un hueco', () => {
    expect(definedRuns([0, 0])).toEqual([
      [
        { index: 0, value: 0 },
        { index: 1, value: 0 },
      ],
    ]);
  });

  it('sin datos no hay tramos', () => {
    expect(definedRuns([null, null])).toEqual([]);
    expect(definedRuns([])).toEqual([]);
  });
});

describe('labelStep', () => {
  it('con espacio de sobra escribe todas las etiquetas', () => {
    expect(labelStep(5, 500, 40)).toBe(1);
  });

  it('con muchas categorías salta etiquetas para que no se pisen', () => {
    expect(labelStep(24, 300, 40)).toBeGreaterThan(1);
  });

  it('con un solo periodo o sin ancho devuelve 1', () => {
    expect(labelStep(1, 100, 50)).toBe(1);
    expect(labelStep(10, 0, 50)).toBe(1);
  });
});

describe('indexAtPosition', () => {
  it('da la categoría bajo una posición X', () => {
    expect(indexAtPosition(50, 40, 400, 4)).toBe(0);
    expect(indexAtPosition(150, 40, 400, 4)).toBe(1);
    expect(indexAtPosition(439, 40, 400, 4)).toBe(3);
  });

  it('fuera del área de dibujo no hay categoría', () => {
    expect(indexAtPosition(10, 40, 400, 4)).toBeNull();
    expect(indexAtPosition(500, 40, 400, 4)).toBeNull();
    expect(indexAtPosition(100, 40, 400, 0)).toBeNull();
  });
});

describe('stackExtent', () => {
  it('suma aparte los positivos y los negativos e ignora los huecos', () => {
    expect(stackExtent([3, -2, null, 4, -1])).toEqual({ positive: 7, negative: -3 });
    expect(stackExtent([null, null])).toEqual({ positive: 0, negative: 0 });
  });
});
