import { describe, expect, it } from 'vitest';

import { PIVOT_METHODS, pivotPoints } from '../src';
import { ALL_INDICATORS, syntheticOhlcv } from './helpers';

/** Ejecuta todos los indicadores con sus parámetros por defecto y devuelve los milisegundos. */
function timeAll(candles: number): number {
  const d = syntheticOhlcv(candles, 42);
  const start = performance.now();
  for (const { run } of ALL_INDICATORS) run(d);
  const last = candles - 1;
  const previous = {
    open: d.open[last]!,
    high: d.high[last]!,
    low: d.low[last]!,
    close: d.close[last]!,
  };
  for (const method of PIVOT_METHODS) pivotPoints(previous, method);
  return performance.now() - start;
}

/**
 * Pruebas de humo de rendimiento. El objetivo del diseño es < 50 ms para 5000 velas con todos
 * los indicadores; los umbrales son holgados para no fallar en máquinas lentas o con carga.
 */
describe('rendimiento', () => {
  it('5000 velas con todos los indicadores, la primera vez (sin calentar), en < 250 ms', () => {
    expect(timeAll(5000)).toBeLessThan(250);
  });

  it('el coste crece de forma lineal: 10 veces más velas cuesta mucho menos de 100 veces más', () => {
    timeAll(5000); // calentamiento
    const best = (candles: number) =>
      Math.min(timeAll(candles), timeAll(candles), timeAll(candles));
    const small = best(5000);
    const large = best(50_000);
    // Lineal: ~10 veces. Cuadrático: ~100 veces.
    expect(large / Math.max(small, 0.5)).toBeLessThan(40);
  });
});
