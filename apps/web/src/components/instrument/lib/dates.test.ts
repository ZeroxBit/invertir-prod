import { describe, expect, it } from 'vitest';
import { MIN_DATE, parseIsoDate, subtractMonths, toIsoDate } from './dates';

describe('toIsoDate', () => {
  it('da la fecha en UTC', () => {
    expect(toIsoDate(new Date('2026-12-01T23:59:59Z'))).toBe('2026-12-01');
    expect(toIsoDate(new Date('2026-12-01T00:00:00Z'))).toBe('2026-12-01');
  });
});

describe('parseIsoDate', () => {
  it('acepta fechas reales como las 00:00 UTC de ese día', () => {
    expect(parseIsoDate('2026-12-01')?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(parseIsoDate('2024-02-29')?.toISOString()).toBe('2024-02-29T00:00:00.000Z');
    expect(parseIsoDate(MIN_DATE)).not.toBeNull();
  });

  it.each([
    '2026-02-30',
    '2026-13-01',
    '2026-00-10',
    '2026-12-32',
    '2025-02-29',
    '1969-12-31',
    '2026-1-1',
    '2026-12-01T00:00:00Z',
    '01/12/2026',
    'ayer',
    '',
  ])('rechaza %j', (value) => {
    expect(parseIsoDate(value)).toBeNull();
  });

  it('rechaza lo que no es un texto', () => {
    expect(parseIsoDate(undefined)).toBeNull();
    expect(parseIsoDate(20261201)).toBeNull();
    expect(parseIsoDate(['2026-12-01'])).toBeNull();
  });
});

describe('subtractMonths', () => {
  it('resta meses de calendario', () => {
    expect(subtractMonths('2026-12-01', 1)).toBe('2026-11-01');
    expect(subtractMonths('2026-12-01', 3)).toBe('2026-09-01');
    expect(subtractMonths('2026-12-01', 12)).toBe('2025-12-01');
    expect(subtractMonths('2026-12-01', 60)).toBe('2021-12-01');
    expect(subtractMonths('2026-01-15', 2)).toBe('2025-11-15');
  });

  it('si el día no existe en el mes resultante, queda en su último día', () => {
    expect(subtractMonths('2026-03-31', 1)).toBe('2026-02-28');
    expect(subtractMonths('2024-03-31', 1)).toBe('2024-02-29');
    expect(subtractMonths('2026-05-31', 3)).toBe('2026-02-28');
    expect(subtractMonths('2024-02-29', 12)).toBe('2023-02-28');
  });

  it('lanza con una fecha inválida', () => {
    expect(() => subtractMonths('2026-02-30', 1)).toThrow();
  });
});
