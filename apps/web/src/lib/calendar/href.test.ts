import { describe, expect, it } from 'vitest';
import { calendarHref, parseCalendarFilters } from './href';

describe('calendarHref', () => {
  it('sin nada es la ruta a secas (la semana de hoy, sin filtros)', () => {
    expect(calendarHref()).toBe('/calendario');
    expect(calendarHref({ week: null, mineOnly: false, includeAll: false })).toBe('/calendario');
  });

  it('lleva la semana y los filtros, en ese orden', () => {
    expect(calendarHref({ week: '2026-12-07' })).toBe('/calendario?semana=2026-12-07');
    expect(calendarHref({ mineOnly: true })).toBe('/calendario?ver=mios');
    expect(calendarHref({ includeAll: true })).toBe('/calendario?todas=1');
    expect(calendarHref({ week: '2026-12-07', mineOnly: true, includeAll: true })).toBe(
      '/calendario?semana=2026-12-07&ver=mios&todas=1',
    );
  });
});

describe('parseCalendarFilters', () => {
  it('lee ?ver=mios y ?todas=1', () => {
    expect(parseCalendarFilters({ ver: 'mios', todas: '1' })).toEqual({
      mineOnly: true,
      includeAll: true,
    });
    expect(parseCalendarFilters({})).toEqual({ mineOnly: false, includeAll: false });
  });

  it.each(['', 'todos', 'MIOS', ['mios', 'otro']])(
    'cualquier otro valor (%j) equivale a no ponerlo',
    (value) => {
      expect(parseCalendarFilters({ ver: value, todas: value })).toEqual({
        mineOnly: false,
        includeAll: false,
      });
    },
  );
});
