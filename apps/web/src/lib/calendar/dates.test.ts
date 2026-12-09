import { describe, expect, it } from 'vitest';
import { dayHeading, dayMonth, longDay, relativeDay, weekTitle, weekYear } from './dates';

describe('longDay', () => {
  it('escribe el día de la semana y la fecha, sin coma', () => {
    expect(longDay('2026-12-09')).toBe('miércoles 9 de diciembre');
    expect(longDay('2026-12-07')).toBe('lunes 7 de diciembre');
    expect(longDay('2026-12-13')).toBe('domingo 13 de diciembre');
  });

  it('con el año si se pide', () => {
    expect(longDay('2027-01-01', true)).toBe('viernes 1 de enero de 2027');
  });

  it('no desplaza ningún día: el primero y el último del año', () => {
    expect(longDay('2026-01-01')).toBe('jueves 1 de enero');
    expect(longDay('2026-12-31')).toBe('jueves 31 de diciembre');
  });

  it('un texto que no es una fecha se devuelve tal cual', () => {
    expect(longDay('mañana')).toBe('mañana');
  });
});

describe('dayMonth', () => {
  it('día y mes, sin día de la semana', () => {
    expect(dayMonth('2026-11-18')).toBe('18 de noviembre');
    expect(dayMonth('2027-03-10')).toBe('10 de marzo');
  });

  it('con el año si se pide', () => {
    expect(dayMonth('2026-11-18', true)).toBe('18 de noviembre de 2026');
    expect(dayMonth('2027-03-10', true)).toBe('10 de marzo de 2027');
  });

  it('no desplaza el día en los extremos del año, ni con ceros a la izquierda', () => {
    expect(dayMonth('2026-01-01')).toBe('1 de enero');
    expect(dayMonth('2026-12-31', true)).toBe('31 de diciembre de 2026');
  });

  it('un texto que no es una fecha se devuelve tal cual', () => {
    expect(dayMonth('pronto')).toBe('pronto');
  });
});

describe('weekTitle', () => {
  it('semana dentro de un mes', () => {
    expect(weekTitle('2026-12-07')).toBe('Del 7 al 13 de diciembre de 2026');
  });

  it('semana que cruza un mes', () => {
    expect(weekTitle('2026-11-30')).toBe('Del 30 de noviembre al 6 de diciembre de 2026');
  });

  it('semana que cruza el año', () => {
    expect(weekTitle('2026-12-28')).toBe('Del 28 de diciembre de 2026 al 3 de enero de 2027');
  });
});

describe('relativeDay y dayHeading', () => {
  it('Hoy, Mañana y Ayer respecto al día de calendario indicado', () => {
    expect(relativeDay('2026-12-09', '2026-12-09')).toBe('Hoy');
    expect(relativeDay('2026-12-10', '2026-12-09')).toBe('Mañana');
    expect(relativeDay('2026-12-08', '2026-12-09')).toBe('Ayer');
    expect(relativeDay('2026-12-11', '2026-12-09')).toBeNull();
  });

  it('funcionan al cambiar de año', () => {
    expect(relativeDay('2027-01-01', '2026-12-31')).toBe('Mañana');
    expect(relativeDay('2026-12-31', '2027-01-01')).toBe('Ayer');
  });

  it('sin saber qué día es hoy (el servidor) nunca hay Hoy, Mañana ni Ayer', () => {
    expect(relativeDay('2026-12-09', null)).toBeNull();
    expect(dayHeading('2026-12-09', { today: null, weekYear: 2026 })).toBe(
      'miércoles 9 de diciembre',
    );
  });

  it('el encabezado suma la fecha al Hoy y no repite el año de la semana', () => {
    expect(dayHeading('2026-12-09', { today: '2026-12-09', weekYear: 2026 })).toBe(
      'Hoy · miércoles 9 de diciembre',
    );
    expect(dayHeading('2026-12-11', { today: '2026-12-09', weekYear: 2026 })).toBe(
      'viernes 11 de diciembre',
    );
  });

  it('lleva el año solo cuando el día es de otro año que su semana', () => {
    expect(dayHeading('2026-12-31', { today: null, weekYear: 2026 })).toBe(
      'jueves 31 de diciembre',
    );
    expect(dayHeading('2027-01-01', { today: null, weekYear: 2026 })).toBe(
      'viernes 1 de enero de 2027',
    );
  });

  it('weekYear es el año del lunes', () => {
    expect(weekYear('2026-12-28')).toBe(2026);
  });
});
