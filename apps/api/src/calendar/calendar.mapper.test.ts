import { describe, expect, it } from 'vitest';

import { toCalendarItem } from './calendar.mapper';
import type { CalendarRow } from './calendar.types';

const row = (overrides: Partial<CalendarRow> = {}): CalendarRow => ({
  symbol: 'AAPL',
  date: '2026-12-10',
  hour: 'amc',
  fiscalYear: 2026,
  fiscalQuarter: 4,
  epsEstimate: 1.62,
  epsActual: null,
  revenueEstimate: 124_000_000_000,
  revenueActual: null,
  name: 'Apple Inc.',
  type: 'stock',
  ...overrides,
});

describe('toCalendarItem', () => {
  it('copia los campos y compone el instrumento', () => {
    expect(toCalendarItem(row(), new Set())).toEqual({
      symbol: 'AAPL',
      date: '2026-12-10',
      hour: 'amc',
      fiscalYear: 2026,
      fiscalQuarter: 4,
      epsEstimate: 1.62,
      epsActual: null,
      revenueEstimate: 124_000_000_000,
      revenueActual: null,
      instrument: { name: 'Apple Inc.', type: 'stock' },
      mine: false,
    });
  });

  it('mine es true si el símbolo está en mis valores, y distingue mayúsculas exactas', () => {
    expect(toCalendarItem(row(), new Set(['AAPL'])).mine).toBe(true);
    expect(toCalendarItem(row(), new Set(['MSFT'])).mine).toBe(false);
    expect(toCalendarItem(row({ symbol: 'BRK.B' }), new Set(['BRK.B'])).mine).toBe(true);
    expect(toCalendarItem(row({ symbol: 'BRK.B' }), new Set(['BRK-B'])).mine).toBe(false);
  });

  it('una empresa fuera del catálogo tiene instrument null', () => {
    expect(toCalendarItem(row({ name: null, type: null }), new Set()).instrument).toBeNull();
  });

  it('mine se decide solo por el símbolo, esté o no la empresa en el catálogo', () => {
    expect(toCalendarItem(row({ name: null, type: null }), new Set(['AAPL'])).mine).toBe(true);
  });

  it('conserva los nulos y los ceros', () => {
    const item = toCalendarItem(
      row({
        hour: null,
        fiscalYear: null,
        fiscalQuarter: null,
        epsEstimate: null,
        epsActual: 0,
        revenueEstimate: null,
        revenueActual: 0,
      }),
      new Set(),
    );
    expect(item).toMatchObject({
      hour: null,
      fiscalYear: null,
      fiscalQuarter: null,
      epsEstimate: null,
      epsActual: 0,
      revenueEstimate: null,
      revenueActual: 0,
    });
  });
});
