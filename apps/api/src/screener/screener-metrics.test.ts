import { rsi } from '@invertir/indicators';
import { describe, expect, it } from 'vitest';

import {
  PERFORMANCE_SESSIONS,
  SCREENER_CANDLES,
  SPARKLINE_POINTS,
  distanceFromHigh,
  isAbove,
  performance,
  technicalMetrics,
} from './screener-metrics';

/** Cierres 1, 2, 3... n: la media de las últimas k es `n - (k - 1) / 2`. */
const ramp = (n: number): number[] => Array.from({ length: n }, (_unused, index) => index + 1);

/** Una serie con subidas y bajadas, determinista. */
const wavy = (n: number): number[] =>
  Array.from({ length: n }, (_unused, index) => 100 + 10 * Math.sin(index / 3) + index * 0.05);

describe('constantes', () => {
  it('son las que pide el filtro', () => {
    expect(SCREENER_CANDLES).toBe(300);
    expect(SPARKLINE_POINTS).toBe(30);
    expect(PERFORMANCE_SESSIONS).toEqual({ perf1m: 21, perf3m: 63, perf1y: 252 });
  });
});

describe('RSI (14)', () => {
  it('es el último valor de rsi(cierres, 14) de @invertir/indicators', () => {
    const closes = wavy(300);
    const series = rsi(closes, 14);
    expect(technicalMetrics(closes).rsi).toBe(series[series.length - 1]);
    expect(technicalMetrics(closes).rsi).toBeGreaterThan(0);
    expect(technicalMetrics(closes).rsi).toBeLessThan(100);
  });

  it('solo subidas: 100; solo bajadas: 0; serie plana: 50', () => {
    expect(technicalMetrics(ramp(40)).rsi).toBe(100);
    expect(technicalMetrics(ramp(40).reverse()).rsi).toBe(0);
    expect(technicalMetrics(Array.from({ length: 40 }, () => 7)).rsi).toBe(50);
  });

  it('con 15 cierres ya hay RSI (14 variaciones) y con 14 no', () => {
    expect(technicalMetrics(wavy(15)).rsi).not.toBeNull();
    expect(technicalMetrics(wavy(14)).rsi).toBeNull();
    expect(technicalMetrics([]).rsi).toBeNull();
  });
});

describe('medias móviles de 50 y 200 sesiones', () => {
  it('son la media simple de los últimos 50 y 200 cierres', () => {
    const metrics = technicalMetrics(ramp(300));
    // 251..300 y 101..300.
    expect(metrics.sma50).toBe(275.5);
    expect(metrics.sma200).toBe(200.5);
  });

  it('con exactamente 50 (o 200) cierres ya hay media; con uno menos, no', () => {
    expect(technicalMetrics(ramp(50)).sma50).toBe(25.5);
    expect(technicalMetrics(ramp(49)).sma50).toBeNull();
    expect(technicalMetrics(ramp(200)).sma200).toBe(100.5);
    expect(technicalMetrics(ramp(199)).sma200).toBeNull();
  });

  it('con 100 cierres hay SMA 50 pero no SMA 200', () => {
    const metrics = technicalMetrics(ramp(100));
    expect(metrics.sma50).toBe(75.5);
    expect(metrics.sma200).toBeNull();
  });
});

describe('rendimientos', () => {
  it('(último cierre / cierre de hace N sesiones − 1) × 100', () => {
    const closes = ramp(300);
    const metrics = technicalMetrics(closes);
    // Último 300; hace 21 sesiones: 279; hace 63: 237; hace 252: 48.
    expect(metrics.perf1m).toBeCloseTo((300 / 279 - 1) * 100, 10);
    expect(metrics.perf3m).toBeCloseTo((300 / 237 - 1) * 100, 10);
    expect(metrics.perf1y).toBeCloseTo((300 / 48 - 1) * 100, 10);
  });

  it('va en porcentaje: un +10 % es 10, no 0.1', () => {
    const closes = [...Array.from({ length: 21 }, () => 100), 110];
    expect(performance(closes, 21)).toBeCloseTo(10, 10);
    expect(performance([...Array.from({ length: 21 }, () => 100), 90], 21)).toBeCloseTo(-10, 10);
  });

  it('hacen falta N + 1 cierres: con N no hay rendimiento', () => {
    expect(performance(ramp(22), 21)).not.toBeNull();
    expect(performance(ramp(21), 21)).toBeNull();
    expect(technicalMetrics(ramp(64)).perf3m).not.toBeNull();
    expect(technicalMetrics(ramp(63)).perf3m).toBeNull();
    expect(technicalMetrics(ramp(253)).perf1y).not.toBeNull();
    expect(technicalMetrics(ramp(252)).perf1y).toBeNull();
  });

  it('con 100 cierres hay 1 y 3 meses pero no 1 año', () => {
    const metrics = technicalMetrics(ramp(100));
    expect(metrics.perf1m).not.toBeNull();
    expect(metrics.perf3m).not.toBeNull();
    expect(metrics.perf1y).toBeNull();
  });

  it('un cierre de partida de cero o negativo no da rendimiento (no se divide entre cero)', () => {
    expect(performance([0, 1, 2], 2)).toBeNull();
    expect(performance([-5, 1, 2], 2)).toBeNull();
  });

  it('un valor sin cambios rinde 0', () => {
    expect(
      performance(
        Array.from({ length: 30 }, () => 50),
        21,
      ),
    ).toBe(0);
  });
});

describe('minigráfico', () => {
  it('los últimos 30 cierres, del más antiguo al más reciente', () => {
    const metrics = technicalMetrics(ramp(300));
    expect(metrics.sparkline).toHaveLength(30);
    expect(metrics.sparkline[0]).toBe(271);
    expect(metrics.sparkline[29]).toBe(300);
  });

  it('con menos de 30 cierres, todos; sin cierres, vacío', () => {
    expect(technicalMetrics(ramp(5)).sparkline).toEqual([1, 2, 3, 4, 5]);
    expect(technicalMetrics([]).sparkline).toEqual([]);
  });

  it('no comparte memoria con los cierres de entrada', () => {
    const closes = ramp(40);
    const { sparkline } = technicalMetrics(closes);
    sparkline[0] = -1;
    expect(closes[10]).toBe(11);
  });
});

describe('sin velas', () => {
  it('todo es null y el minigráfico, vacío', () => {
    expect(technicalMetrics([])).toEqual({
      rsi: null,
      sma50: null,
      sma200: null,
      perf1m: null,
      perf3m: null,
      perf1y: null,
      sparkline: [],
    });
  });
});

describe('distanceFromHigh (distancia al máximo de 52 semanas)', () => {
  it('(precio / máximo − 1) × 100: un 12,5 % por debajo es -12.5', () => {
    expect(distanceFromHigh(87.5, 100)).toBeCloseTo(-12.5, 10);
    expect(distanceFromHigh(50, 200)).toBeCloseTo(-75, 10);
  });

  it('en el máximo es 0 (no -0)', () => {
    expect(Object.is(distanceFromHigh(100, 100), 0)).toBe(true);
  });

  it('si el precio supera al máximo (un máximo nuevo que las velas no recogen), es 0, nunca positiva', () => {
    expect(distanceFromHigh(105, 100)).toBe(0);
  });

  it('sin precio, sin máximo o con un máximo que no es positivo: null', () => {
    expect(distanceFromHigh(null, 100)).toBeNull();
    expect(distanceFromHigh(100, null)).toBeNull();
    expect(distanceFromHigh(100, 0)).toBeNull();
    expect(distanceFromHigh(100, -1)).toBeNull();
    expect(distanceFromHigh(Number.NaN, 100)).toBeNull();
  });
});

describe('isAbove', () => {
  it('precio > media; null si falta alguno de los dos', () => {
    expect(isAbove(101, 100)).toBe(true);
    expect(isAbove(99, 100)).toBe(false);
    expect(isAbove(100, 100)).toBe(false);
    expect(isAbove(null, 100)).toBeNull();
    expect(isAbove(100, null)).toBeNull();
    expect(isAbove(null, null)).toBeNull();
  });
});
