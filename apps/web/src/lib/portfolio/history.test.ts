import { describe, expect, it } from 'vitest';
import { dateToUnix, hasNoNumbers, historyGaps, historyRows, historySegments } from './history';

describe('dateToUnix', () => {
  it('da los segundos Unix de las 00:00 UTC', () => {
    expect(dateToUnix('1970-01-02')).toBe(86_400);
    expect(dateToUnix('2026-12-07')).toBe(Date.UTC(2026, 11, 7) / 1000);
  });

  it('una fecha mal escrita es null', () => {
    expect(dateToUnix('2026-1-7')).toBeNull();
    expect(dateToUnix('')).toBeNull();
    expect(dateToUnix('hoy')).toBeNull();
  });
});

describe('historyRows', () => {
  it('ordena de más antigua a más reciente', () => {
    const rows = historyRows([
      { date: '2026-12-07', value: 3, netContributed: 1 },
      { date: '2026-12-03', value: 1, netContributed: 1 },
      { date: '2026-12-04', value: 2, netContributed: 1 },
    ]);
    expect(rows.map((row) => row.date)).toEqual(['2026-12-03', '2026-12-04', '2026-12-07']);
  });

  it('conserva null como hueco: nunca lo convierte en cero', () => {
    const rows = historyRows([
      { date: '2026-12-03', value: null, netContributed: 100 },
      { date: '2026-12-04', value: 110, netContributed: null },
    ]);
    expect(rows[0]).toMatchObject({ value: null, netContributed: 100 });
    expect(rows[1]).toMatchObject({ value: 110, netContributed: null });
  });

  it('un valor que no es un número finito queda como hueco', () => {
    const rows = historyRows([{ date: '2026-12-03', value: Number.NaN, netContributed: Infinity }]);
    expect(rows[0]).toMatchObject({ value: null, netContributed: null });
  });

  it('descarta fechas inválidas y se queda con la última de las repetidas', () => {
    const rows = historyRows([
      { date: 'mala', value: 1, netContributed: 1 },
      { date: '2026-12-03', value: 1, netContributed: 1 },
      { date: '2026-12-03', value: 2, netContributed: 1 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.value).toBe(2);
  });

  it('sin puntos no hay filas', () => {
    expect(historyRows([])).toEqual([]);
  });
});

describe('hasNoNumbers', () => {
  it('es cierto si ninguna fila tiene números (y si no hay filas)', () => {
    expect(hasNoNumbers([])).toBe(true);
    expect(
      hasNoNumbers(historyRows([{ date: '2026-12-03', value: null, netContributed: null }])),
    ).toBe(true);
  });

  it('es falso si alguna fila tiene valor o capital', () => {
    expect(
      hasNoNumbers(historyRows([{ date: '2026-12-03', value: null, netContributed: 0 }])),
    ).toBe(false);
  });
});

describe('historySegments', () => {
  const rows = historyRows([
    { date: '2026-12-01', value: 10, netContributed: 5 },
    { date: '2026-12-02', value: 11, netContributed: 5 },
    { date: '2026-12-03', value: null, netContributed: 5 },
    { date: '2026-12-04', value: null, netContributed: 6 },
    { date: '2026-12-05', value: 14, netContributed: null },
    { date: '2026-12-06', value: null, netContributed: 6 },
    { date: '2026-12-07', value: 16, netContributed: 6 },
  ]);

  it('un hueco corta la serie en tramos: nada une el antes y el después', () => {
    const segments = historySegments(rows, 'value');
    expect(segments.map((segment) => segment.map((point) => point.value))).toEqual([
      [10, 11],
      [14],
      [16],
    ]);
    expect(segments[0]?.map((point) => point.time)).toEqual([
      dateToUnix('2026-12-01'),
      dateToUnix('2026-12-02'),
    ]);
  });

  it('cada campo se corta con sus propios huecos', () => {
    expect(
      historySegments(rows, 'netContributed').map((segment) => segment.map((p) => p.value)),
    ).toEqual([
      [5, 5, 5, 6],
      [6, 6],
    ]);
  });

  it('sin huecos es un solo tramo y sin datos no hay ninguno', () => {
    expect(historySegments(rows.slice(0, 2), 'value')).toHaveLength(1);
    expect(historySegments([], 'value')).toEqual([]);
    expect(historySegments(rows.slice(2, 4), 'value')).toEqual([]);
  });

  it('el cero es un dato, no un hueco', () => {
    const zero = historyRows([{ date: '2026-12-01', value: 0, netContributed: 0 }]);
    expect(historySegments(zero, 'value')).toEqual([
      [{ time: dateToUnix('2026-12-01'), value: 0 }],
    ]);
  });
});

describe('historyGaps', () => {
  const rows = historyRows([
    { date: '2026-12-01', value: null, netContributed: 5 },
    { date: '2026-12-02', value: null, netContributed: 5 },
    { date: '2026-12-03', value: 12, netContributed: 5 },
    { date: '2026-12-04', value: null, netContributed: 5 },
    { date: '2026-12-05', value: 14, netContributed: 5 },
  ]);

  it('agrupa las fechas seguidas sin dato', () => {
    expect(historyGaps(rows, 'value')).toEqual([
      { from: '2026-12-01', to: '2026-12-02', count: 2 },
      { from: '2026-12-04', to: '2026-12-04', count: 1 },
    ]);
  });

  it('sin huecos no devuelve nada', () => {
    expect(historyGaps(rows, 'netContributed')).toEqual([]);
    expect(historyGaps([], 'value')).toEqual([]);
  });
});
