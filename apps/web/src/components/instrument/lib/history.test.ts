import { describe, expect, it } from 'vitest';
import { buildHistoryRows, paginate, summarizePeriod } from './history';
import { makeCandle, utc } from '../../chart/lib/test-helpers';

const CANDLES = [
  makeCandle(utc(2026, 11, 26), { open: 98, high: 101, low: 97, close: 100, volume: 1000 }),
  makeCandle(utc(2026, 11, 27), { open: 100, high: 112, low: 99, close: 110, volume: 3000 }),
  makeCandle(utc(2026, 11, 30), { open: 110, high: 111, low: 94, close: 99, volume: 2000 }),
];

describe('buildHistoryRows', () => {
  it('calcula el cambio % contra el cierre de la vela anterior', () => {
    const rows = buildHistoryRows(CANDLES);

    expect(rows[1]?.changePercent).toBeCloseTo(10, 10);
    expect(rows[2]?.changePercent).toBeCloseTo(-10, 10);
  });

  it('la primera vela no tiene cierre anterior: su cambio es null', () => {
    expect(buildHistoryRows(CANDLES)[0]?.changePercent).toBeNull();
  });

  it('conserva los datos de la vela y no modifica la entrada', () => {
    const copy = structuredClone(CANDLES);
    const rows = buildHistoryRows(CANDLES);

    expect(rows[1]).toMatchObject(CANDLES[1]!);
    expect(CANDLES).toEqual(copy);
  });

  it('con un cierre anterior de 0 el cambio es null (no infinito)', () => {
    const rows = buildHistoryRows([makeCandle(1, { close: 0 }), makeCandle(2, { close: 5 })]);
    expect(rows[1]?.changePercent).toBeNull();
  });

  it('sin velas devuelve una lista vacía', () => {
    expect(buildHistoryRows([])).toEqual([]);
  });
});

describe('summarizePeriod', () => {
  it('da el cambio, el máximo y el mínimo con su fecha, y el volumen medio', () => {
    const summary = summarizePeriod(CANDLES);

    // de la apertura de la primera vela (98) al último cierre (99)
    expect(summary?.changePercent).toBeCloseTo((1 / 98) * 100, 10);
    expect(summary?.high).toEqual({ value: 112, time: utc(2026, 11, 27) });
    expect(summary?.low).toEqual({ value: 94, time: utc(2026, 11, 30) });
    expect(summary?.averageVolume).toBe(2000);
    expect(summary?.count).toBe(3);
  });

  it('sin volumen (divisas) el volumen medio es null', () => {
    const summary = summarizePeriod(CANDLES.map((candle) => ({ ...candle, volume: 0 })));
    expect(summary?.averageVolume).toBeNull();
  });

  it('con una sola vela funciona', () => {
    const summary = summarizePeriod([CANDLES[0]!]);
    expect(summary).toMatchObject({ count: 1, high: { value: 101 }, low: { value: 97 } });
  });

  it('sin velas devuelve null', () => {
    expect(summarizePeriod([])).toBeNull();
  });
});

describe('paginate', () => {
  const items = Array.from({ length: 120 }, (_, index) => index + 1);

  it('corta en páginas de 50 e indica qué filas se ven', () => {
    const first = paginate(items, 1, 50);
    expect(first.items).toHaveLength(50);
    expect(first).toMatchObject({
      page: 1,
      totalPages: 3,
      total: 120,
      firstIndex: 1,
      lastIndex: 50,
    });

    const last = paginate(items, 3, 50);
    expect(last.items).toEqual(items.slice(100));
    expect(last).toMatchObject({ page: 3, firstIndex: 101, lastIndex: 120 });
  });

  it('una página fuera de rango se ajusta a la primera o a la última', () => {
    expect(paginate(items, 99, 50).page).toBe(3);
    expect(paginate(items, 0, 50).page).toBe(1);
    expect(paginate(items, -4, 50).page).toBe(1);
    expect(paginate(items, Number.NaN, 50).page).toBe(1);
  });

  it('una lista exacta de 50 no crea una página vacía', () => {
    expect(paginate(items.slice(0, 50), 1, 50).totalPages).toBe(1);
    expect(paginate(items.slice(0, 51), 1, 50).totalPages).toBe(2);
  });

  it('una lista vacía tiene una página sin filas', () => {
    expect(paginate([], 1, 50)).toEqual({
      items: [],
      page: 1,
      totalPages: 1,
      total: 0,
      firstIndex: 0,
      lastIndex: 0,
    });
  });
});
