import { BadRequestException } from '@nestjs/common';
import {
  EARNINGS_CALENDAR_FUTURE_DAYS,
  EARNINGS_CALENDAR_MAX_RANGE_DAYS,
  EARNINGS_CALENDAR_PAST_DAYS,
} from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  DATE_OUT_OF_RANGE_ERROR,
  RANGE_REVERSED_ERROR,
  RANGE_TOO_LONG_ERROR,
  SYMBOL_MAX_RANGE_DAYS,
  SYMBOL_RANGE_TOO_LONG_ERROR,
  calendarDaysBetween,
  resolveCalendarRange,
} from './calendar-range';

/** El mensaje del 400 que lanza `resolveCalendarRange`, o `null` si el rango es válido. */
function rejection(query: { from?: string; to?: string; symbol?: string }, today = '2026-12-09') {
  try {
    resolveCalendarRange(query, today);
    return null;
  } catch (error) {
    if (error instanceof BadRequestException) return error.message;
    throw error;
  }
}

describe('calendarDaysBetween', () => {
  it('cuenta los días entre dos fechas, sin contar la primera', () => {
    expect(calendarDaysBetween('2026-12-07', '2026-12-07')).toBe(0);
    expect(calendarDaysBetween('2026-12-07', '2026-12-13')).toBe(6);
    expect(calendarDaysBetween('2026-12-13', '2026-12-07')).toBe(-6);
  });

  it('no se desfasa con los cambios de hora ni con los bisiestos', () => {
    expect(calendarDaysBetween('2026-03-07', '2026-03-09')).toBe(2);
    expect(calendarDaysBetween('2026-11-01', '2026-11-02')).toBe(1);
    expect(calendarDaysBetween('2024-02-28', '2024-03-01')).toBe(2);
    expect(calendarDaysBetween('2025-02-28', '2025-03-01')).toBe(1);
  });
});

describe('resolveCalendarRange: sin fechas (la semana actual, de lunes a domingo)', () => {
  it.each([
    ['2026-12-07', '2026-12-07', '2026-12-13'], // lunes
    ['2026-12-09', '2026-12-07', '2026-12-13'], // miércoles
    ['2026-12-13', '2026-12-07', '2026-12-13'], // domingo
    ['2026-12-14', '2026-12-14', '2026-12-20'], // el lunes siguiente
    ['2026-12-31', '2026-12-28', '2027-01-03'], // cruza el año
    ['2028-02-29', '2028-02-28', '2028-03-05'], // bisiesto
    ['2026-03-01', '2026-02-23', '2026-03-01'], // cruza el mes
  ])('hoy %s da de %s a %s', (today, from, to) => {
    expect(resolveCalendarRange({}, today)).toEqual({ from, to });
  });

  it('con symbol y sin fechas también es la semana actual', () => {
    expect(resolveCalendarRange({ symbol: 'AAPL' }, '2026-12-09')).toEqual({
      from: '2026-12-07',
      to: '2026-12-13',
    });
  });
});

describe('resolveCalendarRange: una sola fecha (la otra es ±6 días)', () => {
  it('solo from: to es 6 días después', () => {
    expect(resolveCalendarRange({ from: '2026-12-10' }, '2026-12-09')).toEqual({
      from: '2026-12-10',
      to: '2026-12-16',
    });
  });

  it('solo to: from es 6 días antes', () => {
    expect(resolveCalendarRange({ to: '2026-12-10' }, '2026-12-09')).toEqual({
      from: '2026-12-04',
      to: '2026-12-10',
    });
  });

  it('cruza el mes, el año y el 29 de febrero', () => {
    expect(resolveCalendarRange({ from: '2026-12-29' }, '2026-12-09').to).toBe('2027-01-04');
    expect(resolveCalendarRange({ to: '2027-01-03' }, '2026-12-09').from).toBe('2026-12-28');
    expect(resolveCalendarRange({ from: '2024-02-25' }, '2026-12-09').to).toBe('2024-03-02');
    expect(resolveCalendarRange({ from: '2025-02-25' }, '2026-12-09').to).toBe('2025-03-03');
  });

  it('no depende de hoy', () => {
    expect(resolveCalendarRange({ from: '2026-12-10' }, '2030-01-01')).toEqual({
      from: '2026-12-10',
      to: '2026-12-16',
    });
  });

  it('con symbol, la otra fecha también es ±6 días', () => {
    expect(resolveCalendarRange({ from: '2026-12-09', symbol: 'AAPL' }, '2026-12-09')).toEqual({
      from: '2026-12-09',
      to: '2026-12-15',
    });
  });

  it('una fecha en el límite del calendario da un 400 claro, no un error interno', () => {
    expect(rejection({ from: '9999-12-31' })).toBe(DATE_OUT_OF_RANGE_ERROR);
    expect(rejection({ to: '0001-01-02' })).toBe(DATE_OUT_OF_RANGE_ERROR);
  });
});

describe('resolveCalendarRange: las dos fechas, sin symbol', () => {
  it('el límite son 31 días contando los dos extremos', () => {
    expect(EARNINGS_CALENDAR_MAX_RANGE_DAYS).toBe(31);
    expect(resolveCalendarRange({ from: '2026-12-01', to: '2026-12-31' }, '2026-12-09')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });

  it('32 días se rechazan', () => {
    expect(rejection({ from: '2026-12-01', to: '2027-01-01' })).toBe(RANGE_TOO_LONG_ERROR);
  });

  it('con bisiesto: 31 días de 2024-02-01 a 2024-03-02, 32 hasta el 3', () => {
    expect(rejection({ from: '2024-02-01', to: '2024-03-02' })).toBeNull();
    expect(rejection({ from: '2024-02-01', to: '2024-03-03' })).toBe(RANGE_TOO_LONG_ERROR);
  });

  it('sin bisiesto: 31 días de 2025-02-01 a 2025-03-03, 32 hasta el 4', () => {
    expect(rejection({ from: '2025-02-01', to: '2025-03-03' })).toBeNull();
    expect(rejection({ from: '2025-02-01', to: '2025-03-04' })).toBe(RANGE_TOO_LONG_ERROR);
  });

  it('un solo día es válido', () => {
    expect(resolveCalendarRange({ from: '2026-12-09', to: '2026-12-09' }, '2030-01-01')).toEqual({
      from: '2026-12-09',
      to: '2026-12-09',
    });
  });

  it('to anterior a from se rechaza', () => {
    expect(rejection({ from: '2026-12-09', to: '2026-12-08' })).toBe(RANGE_REVERSED_ERROR);
  });

  it('el rango puede estar en el pasado o en el futuro: no depende de hoy', () => {
    expect(rejection({ from: '2020-01-01', to: '2020-01-31' }, '2026-12-09')).toBeNull();
    expect(rejection({ from: '2030-01-01', to: '2030-01-31' }, '2026-12-09')).toBeNull();
  });

  it('el mensaje de rango largo está en español y dice los dos límites', () => {
    expect(RANGE_TOO_LONG_ERROR).toBe(
      'El rango no puede pasar de 31 días contando from y to; con symbol puede llegar a 113',
    );
  });
});

describe('resolveCalendarRange: con symbol', () => {
  it('el límite es lo que se descarga: pasado + futuro + 1 días', () => {
    expect(SYMBOL_MAX_RANGE_DAYS).toBe(
      EARNINGS_CALENDAR_PAST_DAYS + EARNINGS_CALENDAR_FUTURE_DAYS + 1,
    );
    expect(SYMBOL_MAX_RANGE_DAYS).toBe(113);
  });

  it('acepta la ventana de la ficha: de hoy a hoy + 91 (92 días)', () => {
    expect(
      resolveCalendarRange({ from: '2026-12-09', to: '2027-03-10', symbol: 'AAPL' }, '2026-12-09'),
    ).toEqual({ from: '2026-12-09', to: '2027-03-10' });
  });

  it('acepta exactamente 113 días y rechaza 114', () => {
    // 2026-12-09 + 112 días = 2027-03-31.
    expect(rejection({ from: '2026-12-09', to: '2027-03-31', symbol: 'AAPL' })).toBeNull();
    expect(rejection({ from: '2026-12-09', to: '2027-04-01', symbol: 'AAPL' })).toBe(
      SYMBOL_RANGE_TOO_LONG_ERROR,
    );
  });

  it('un rango de 32 días, que sin symbol se rechaza, con symbol se acepta', () => {
    expect(rejection({ from: '2026-12-01', to: '2027-01-01' })).toBe(RANGE_TOO_LONG_ERROR);
    expect(rejection({ from: '2026-12-01', to: '2027-01-01', symbol: 'AAPL' })).toBeNull();
  });

  it('con symbol, to anterior a from también se rechaza', () => {
    expect(rejection({ from: '2026-12-09', to: '2026-12-01', symbol: 'AAPL' })).toBe(
      RANGE_REVERSED_ERROR,
    );
  });
});
