import { describe, expect, it } from 'vitest';

import { event } from '../../test/helpers/earnings-calendar';
import { isValidCalendarEvent, prepareEvents } from './events';

const RANGE = { from: '2026-12-02', to: '2026-12-15' };

describe('isValidCalendarEvent', () => {
  it('acepta un evento correcto, con y sin datos opcionales', () => {
    expect(isValidCalendarEvent(event('AAPL', '2026-12-09'), RANGE)).toBe(true);
    expect(
      isValidCalendarEvent(
        event('BF.B', '2026-12-09', {
          hour: null,
          fiscalYear: null,
          fiscalQuarter: null,
          epsEstimate: null,
          revenueEstimate: null,
        }),
        RANGE,
      ),
    ).toBe(true);
  });

  it('el símbolo sigue el patrón de la tabla', () => {
    for (const symbol of ['aapl', '', ' AAPL', 'A B', '.AAPL', 'A..B', 'X'.repeat(21), 'AÑO']) {
      expect(isValidCalendarEvent(event(symbol, '2026-12-09'), RANGE)).toBe(false);
    }
    for (const symbol of ['A', 'BRK.B', 'BF-B', '1ABC', 'A/B', 'X'.repeat(20)]) {
      expect(isValidCalendarEvent(event(symbol, '2026-12-09'), RANGE)).toBe(true);
    }
  });

  it('la fecha cae dentro del rango, ambos extremos incluidos', () => {
    expect(isValidCalendarEvent(event('A', '2026-12-02'), RANGE)).toBe(true);
    expect(isValidCalendarEvent(event('A', '2026-12-15'), RANGE)).toBe(true);
    expect(isValidCalendarEvent(event('A', '2026-12-01'), RANGE)).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-16'), RANGE)).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-9'), RANGE)).toBe(false);
  });

  it('el periodo fiscal está en rango (trimestre 1 a 4, año 1990 a 2100)', () => {
    expect(isValidCalendarEvent(event('A', '2026-12-09', { fiscalQuarter: 0 }), RANGE)).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-09', { fiscalQuarter: 5 }), RANGE)).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-09', { fiscalQuarter: 2.5 }), RANGE)).toBe(
      false,
    );
    expect(isValidCalendarEvent(event('A', '2026-12-09', { fiscalYear: 1989 }), RANGE)).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-09', { fiscalYear: 2101 }), RANGE)).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-09', { fiscalYear: 1990 }), RANGE)).toBe(true);
  });

  it('los números son finitos y los ingresos no negativos', () => {
    expect(isValidCalendarEvent(event('A', '2026-12-09', { epsEstimate: NaN }), RANGE)).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-09', { epsActual: Infinity }), RANGE)).toBe(
      false,
    );
    expect(isValidCalendarEvent(event('A', '2026-12-09', { epsActual: -0.4 }), RANGE)).toBe(true);
    expect(isValidCalendarEvent(event('A', '2026-12-09', { revenueEstimate: -1 }), RANGE)).toBe(
      false,
    );
    expect(
      isValidCalendarEvent(event('A', '2026-12-09', { revenueActual: -Infinity }), RANGE),
    ).toBe(false);
    expect(isValidCalendarEvent(event('A', '2026-12-09', { revenueActual: 0 }), RANGE)).toBe(true);
  });
});

describe('prepareEvents', () => {
  it('descarta las inválidas (y las cuenta) y quita los repetidos, en el orden recibido', () => {
    const result = prepareEvents(
      [
        event('B', '2026-12-09'),
        event('bad symbol', '2026-12-09'),
        event('A', '2026-12-09'),
        event('B', '2026-12-09', { epsEstimate: 9 }),
        event('A', '2026-12-10'),
        event('C', '2026-12-30'),
      ],
      RANGE,
    );

    expect(result.events.map((item) => `${item.symbol}|${item.date}`)).toEqual([
      'B|2026-12-09',
      'A|2026-12-09',
      'A|2026-12-10',
    ]);
    expect(result.events[0]?.epsEstimate).toBe(1.2);
    expect(result.invalid).toBe(2);
  });

  it('una lista vacía da un resultado vacío', () => {
    expect(prepareEvents([], RANGE)).toEqual({ events: [], invalid: 0 });
  });
});
