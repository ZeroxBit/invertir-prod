import { describe, expect, it } from 'vitest';

import { parseIsoInstant } from './iso-instant';

describe('parseIsoInstant', () => {
  it('interpreta una fecha sin hora a las 00:00 UTC', () => {
    expect(parseIsoInstant('2026-03-02')?.toISOString()).toBe('2026-03-02T00:00:00.000Z');
  });

  it('interpreta fecha y hora en UTC (Z)', () => {
    expect(parseIsoInstant('2026-03-02T14:30:00Z')?.toISOString()).toBe('2026-03-02T14:30:00.000Z');
    expect(parseIsoInstant('2026-03-02T14:30Z')?.toISOString()).toBe('2026-03-02T14:30:00.000Z');
  });

  it('conserva los milisegundos y trunca las fracciones más finas', () => {
    expect(parseIsoInstant('2026-03-02T14:30:00.123Z')?.toISOString()).toBe(
      '2026-03-02T14:30:00.123Z',
    );
    expect(parseIsoInstant('2026-03-02T14:30:00.5Z')?.toISOString()).toBe(
      '2026-03-02T14:30:00.500Z',
    );
    expect(parseIsoInstant('2026-03-02T14:30:00.123456789Z')?.toISOString()).toBe(
      '2026-03-02T14:30:00.123Z',
    );
  });

  it('aplica el desplazamiento horario, con o sin dos puntos', () => {
    expect(parseIsoInstant('2026-03-02T09:30:00-05:00')?.toISOString()).toBe(
      '2026-03-02T14:30:00.000Z',
    );
    expect(parseIsoInstant('2026-03-02T09:30:00-0500')?.toISOString()).toBe(
      '2026-03-02T14:30:00.000Z',
    );
    expect(parseIsoInstant('2026-03-02T16:00:00+01:30')?.toISOString()).toBe(
      '2026-03-02T14:30:00.000Z',
    );
  });

  it('acepta el 29 de febrero solo en año bisiesto', () => {
    expect(parseIsoInstant('2028-02-29')).not.toBeNull();
    expect(parseIsoInstant('2026-02-29')).toBeNull();
  });

  it.each([
    ['2026-02-30', 'fecha imposible'],
    ['2026-13-01', 'mes 13'],
    ['2026-00-10', 'mes 0'],
    ['2026-03-00', 'día 0'],
    ['2026-03-02T24:00:00Z', 'hora 24'],
    ['2026-03-02T14:60:00Z', 'minuto 60'],
    ['2026-03-02T14:30:60Z', 'segundo 60'],
    ['2026-03-02T14:30:00', 'hora sin zona horaria'],
    ['2026-03-02T14:30:00+25:00', 'desplazamiento de 25 horas'],
    ['2026-03-02T14:30:00+01:75', 'desplazamiento con 75 minutos'],
    ['2026-03-02 14:30:00Z', 'separador con espacio'],
    ['02/03/2026', 'otro formato'],
    ['ayer', 'texto libre'],
    ['', 'vacío'],
    ['1772409600', 'segundos Unix'],
  ])('rechaza %s (%s)', (value) => {
    expect(parseIsoInstant(value)).toBeNull();
  });

  it('rechaza lo que no es un texto', () => {
    expect(parseIsoInstant(undefined)).toBeNull();
    expect(parseIsoInstant(null)).toBeNull();
    expect(parseIsoInstant(1772409600)).toBeNull();
    expect(parseIsoInstant(['2026-03-02'])).toBeNull();
  });
});
