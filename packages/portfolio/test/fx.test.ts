import { describe, expect, it } from 'vitest';

import { FX_MAX_AGE_DAYS, createFxTable } from '../src';
import { dailyCloses } from './helpers';

describe('createFxTable', () => {
  const table = createFxTable({
    daily: {
      'EUR/USD': [
        { date: '2026-01-02', close: 1.1 },
        { date: '2026-01-05', close: 1.2 },
        { date: '2026-01-06', close: 1.3 },
        { date: '2026-02-20', close: 1.4 },
      ],
    },
    current: { 'EUR/USD': { rate: 1.45, at: '2026-12-07T20:00:00.000Z', source: 'quote' } },
  });

  it('rateAt: el cierre de esa fecha', () => {
    expect(table.rateAt('EUR/USD', '2026-01-05')).toBe(1.2);
    expect(table.rateAt('EUR/USD', '2026-02-20')).toBe(1.4);
  });

  it('rateAt: sin cierre ese día usa el último anterior (fin de semana)', () => {
    expect(table.rateAt('EUR/USD', '2026-01-03')).toBe(1.1); // sábado
    expect(table.rateAt('EUR/USD', '2026-01-04')).toBe(1.1); // domingo
    expect(table.rateAt('EUR/USD', '2026-01-10')).toBe(1.3);
  });

  it('rateAt: hasta 7 días naturales de antigüedad', () => {
    expect(FX_MAX_AGE_DAYS).toBe(7);
    expect(table.rateAt('EUR/USD', '2026-01-13')).toBe(1.3); // 7 días tras el 6
    expect(table.rateAt('EUR/USD', '2026-01-14')).toBeNull(); // 8 días
  });

  it('rateAt: antes del primer cierre, null', () => {
    expect(table.rateAt('EUR/USD', '2026-01-01')).toBeNull();
  });

  it('rateAt: par desconocido o sin datos, null', () => {
    expect(table.rateAt('GBP/USD', '2026-01-05')).toBeNull();
    expect(table.rateAt('XXX/USD', '2026-01-05')).toBeNull();
  });

  it('rateAt: la búsqueda binaria acierta en una serie larga', () => {
    const closes = dailyCloses(
      '2006-01-01',
      Array.from({ length: 7000 }, (_, i) => 1 + i / 10_000),
    );
    const long = createFxTable({ daily: { 'USD/MXN': closes }, current: {} });
    for (const index of [0, 1, 2999, 3000, 6998, 6999]) {
      const entry = closes[index]!;
      expect(long.rateAt('USD/MXN', entry.date)).toBe(entry.close);
    }
    expect(long.rateAt('USD/MXN', '2026-12-31')).toBeNull(); // pasados los 7 días del último cierre
  });

  it('rateAt: con un hueco, el cierre anterior solo vale 7 días', () => {
    const gap = createFxTable({
      daily: {
        'USD/MXN': [
          { date: '2026-03-01', close: 17 },
          { date: '2026-03-20', close: 18 },
        ],
      },
      current: {},
    });
    expect(gap.rateAt('USD/MXN', '2026-03-08')).toBe(17);
    expect(gap.rateAt('USD/MXN', '2026-03-09')).toBeNull();
    expect(gap.rateAt('USD/MXN', '2026-03-20')).toBe(18);
  });

  it('descarta los cierres que no son un número positivo', () => {
    const dirty = createFxTable({
      daily: {
        'EUR/USD': [
          { date: '2026-01-01', close: 1.1 },
          { date: '2026-01-02', close: 0 },
          { date: '2026-01-03', close: Number.NaN },
        ],
      },
      current: {},
    });
    expect(dirty.rateAt('EUR/USD', '2026-01-03')).toBe(1.1);
  });

  it('lanza un error si los cierres no van en orden ascendente', () => {
    expect(() =>
      createFxTable({
        daily: {
          'EUR/USD': [
            { date: '2026-01-02', close: 1.1 },
            { date: '2026-01-01', close: 1.2 },
          ],
        },
        current: {},
      }),
    ).toThrow(RangeError);
  });

  it('current: el tipo de cambio actual con su origen', () => {
    expect(table.current('EUR/USD')).toEqual({
      rate: 1.45,
      at: '2026-12-07T20:00:00.000Z',
      source: 'quote',
    });
    expect(table.current('GBP/USD')).toBeNull();
  });

  it('current: un valor no positivo cuenta como que falta', () => {
    const bad = createFxTable({
      daily: {},
      current: { 'USD/MXN': { rate: 0, at: '2026-12-07T20:00:00.000Z', source: 'daily' } },
    });
    expect(bad.current('USD/MXN')).toBeNull();
  });
});
