import { describe, expect, it } from 'vitest';
import {
  defaultWeek,
  isBeyondRetention,
  parseWeekParam,
  shiftWeek,
  weekCoverage,
  weekDays,
  weekEnd,
} from './week';

describe('parseWeekParam', () => {
  it.each([
    ['2026-12-07', '2026-12-07'], // lunes
    ['2026-12-09', '2026-12-07'], // miércoles
    ['2026-12-13', '2026-12-07'], // domingo: sigue en la semana del lunes 7
    ['2026-12-14', '2026-12-14'],
    ['2027-01-01', '2026-12-28'], // el viernes 1 de enero es de la semana que empezó en 2026
  ])('%s es de la semana del lunes %s', (value, monday) => {
    expect(parseWeekParam(value)).toBe(monday);
  });

  it.each([
    undefined,
    '',
    'hoy',
    '2026-02-30',
    '2026-13-01',
    '2026-12-9',
    '2026-12-09T00:00:00Z',
    ' 2026-12-09',
    '0001-01-01',
    '9999-12-31',
    ['2026-12-07', '2026-12-14'],
  ])('un valor que no es una fecha usable (%j) da null', (value) => {
    expect(parseWeekParam(value)).toBeNull();
  });
});

describe('shiftWeek y weekEnd', () => {
  it('avanza y retrocede semanas enteras', () => {
    expect(shiftWeek('2026-12-07', 1)).toBe('2026-12-14');
    expect(shiftWeek('2026-12-07', -1)).toBe('2026-11-30');
  });

  it('cruza el cambio de año en las dos direcciones', () => {
    expect(shiftWeek('2026-12-28', 1)).toBe('2027-01-04');
    expect(shiftWeek('2027-01-04', -1)).toBe('2026-12-28');
  });

  it('cruza el 29 de febrero de un año bisiesto', () => {
    expect(shiftWeek('2028-02-21', 1)).toBe('2028-02-28');
    expect(shiftWeek('2028-02-28', 1)).toBe('2028-03-06');
  });

  it('el domingo es seis días después del lunes', () => {
    expect(weekEnd('2026-12-07')).toBe('2026-12-13');
    expect(weekEnd('2026-12-28')).toBe('2027-01-03');
  });

  it('weekDays da los siete días de lunes a domingo', () => {
    expect(weekDays('2026-12-28')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
  });
});

describe('defaultWeek', () => {
  it.each([
    ['lunes', '2026-12-07'],
    ['martes', '2026-12-08'],
    ['miércoles', '2026-12-09'],
    ['jueves', '2026-12-10'],
    ['viernes', '2026-12-11'],
  ])('un %s es la semana de hoy', (_name, today) => {
    expect(defaultWeek(today)).toBe('2026-12-07');
  });

  it.each([
    ['sábado', '2026-12-12'],
    ['domingo', '2026-12-13'],
  ])('un %s (bolsa cerrada) es la semana siguiente', (_name, today) => {
    expect(defaultWeek(today)).toBe('2026-12-14');
  });

  it('el domingo de fin de año la semana siguiente es la del año nuevo', () => {
    expect(defaultWeek('2026-12-27')).toBe('2026-12-28');
    expect(defaultWeek('2027-01-03')).toBe('2027-01-04');
  });
});

describe('weekCoverage', () => {
  const coverage = { from: '2026-11-18', to: '2027-03-10' };

  it('una semana dentro de lo descargado está cubierta y completa', () => {
    expect(weekCoverage('2026-12-07', coverage)).toEqual({
      kind: 'covered',
      startsBefore: null,
      endsAfter: null,
    });
  });

  it('una semana que empieza antes del primer día descargado está cubierta en parte (faltan los primeros días)', () => {
    expect(weekCoverage('2026-11-16', coverage)).toEqual({
      kind: 'covered',
      startsBefore: '2026-11-18',
      endsAfter: null,
    });
    // Termina justo el primer día descargado: sigue tocándolo.
    expect(weekCoverage('2026-11-12', { from: '2026-11-15', to: '2027-03-10' })).toEqual({
      kind: 'covered',
      startsBefore: '2026-11-15',
      endsAfter: null,
    });
  });

  it('una semana que acaba después del último día descargado está cubierta en parte (faltan los últimos días)', () => {
    expect(weekCoverage('2027-03-08', coverage)).toEqual({
      kind: 'covered',
      startsBefore: null,
      endsAfter: '2027-03-10',
    });
  });

  it('una semana que empieza el mismo día del último descargado también lo toca', () => {
    expect(weekCoverage('2027-03-08', { from: '2026-11-18', to: '2027-03-08' })).toEqual({
      kind: 'covered',
      startsBefore: null,
      endsAfter: '2027-03-08',
    });
  });

  it('una cobertura de unos pocos días dentro de una semana falta por los dos lados', () => {
    expect(weekCoverage('2026-12-07', { from: '2026-12-09', to: '2026-12-10' })).toEqual({
      kind: 'covered',
      startsBefore: '2026-12-09',
      endsAfter: '2026-12-10',
    });
  });

  it('una semana entera anterior al primer día descargado está "before", con ese día', () => {
    expect(weekCoverage('2026-11-09', coverage)).toEqual({ kind: 'before', from: '2026-11-18' });
    expect(weekCoverage('2026-01-05', coverage)).toEqual({ kind: 'before', from: '2026-11-18' });
  });

  it('una semana entera posterior al último día descargado está "after", con ese día', () => {
    expect(weekCoverage('2027-03-15', coverage)).toEqual({ kind: 'after', to: '2027-03-10' });
    expect(weekCoverage('2027-03-11', { from: '2026-11-18', to: '2027-03-10' })).toEqual({
      kind: 'after',
      to: '2027-03-10',
    });
  });

  it('sin ningún día descargado, ninguna semana está cubierta', () => {
    expect(weekCoverage('2026-12-07', { from: null, to: null })).toEqual({ kind: 'none' });
  });
});

describe('isBeyondRetention', () => {
  // Hoy es el miércoles 9 de diciembre de 2026: 90 días atrás es el 10 de septiembre.
  const today = '2026-12-09';

  it('una semana cuyo domingo es anterior a hoy − 90 días ya no se guarda', () => {
    expect(isBeyondRetention('2026-08-31', today)).toBe(true); // su domingo es el 6 de septiembre
    expect(isBeyondRetention('2026-01-05', today)).toBe(true);
  });

  it('una semana que todavía toca los últimos 90 días sí se guarda', () => {
    expect(isBeyondRetention('2026-09-07', today)).toBe(false); // su domingo es el 13 de septiembre
    expect(isBeyondRetention('2026-11-09', today)).toBe(false);
    expect(isBeyondRetention('2026-12-07', today)).toBe(false);
    expect(isBeyondRetention('2027-03-15', today)).toBe(false);
  });
});
