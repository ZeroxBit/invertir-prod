import { afterEach, describe, expect, it } from 'vitest';

import {
  dateInZone,
  dateOnly,
  formatDateOnly,
  formatLongDate,
  isIsoDate,
  systemTimeZone,
  todayForUser,
} from './dates';
import { useTimeZone } from './time-zone.test-utils';

describe('isIsoDate', () => {
  it.each(['2026-03-02', '1970-01-01', '2024-02-29', '2000-02-29', '9999-12-31'])(
    'acepta %s',
    (value) => {
      expect(isIsoDate(value)).toBe(true);
    },
  );

  it.each([
    ['30 de febrero', '2026-02-30'],
    ['29 de febrero sin bisiesto', '2026-02-29'],
    ['29 de febrero de 1900', '1900-02-29'],
    ['mes 13', '2026-13-01'],
    ['mes 0', '2026-00-10'],
    ['día 0', '2026-01-00'],
    ['día 32', '2026-01-32'],
    ['sin ceros', '2026-3-2'],
    ['con hora', '2026-03-02T00:00:00Z'],
    ['con espacios', ' 2026-03-02'],
    ['con barras', '2026/03/02'],
    ['al revés', '02-03-2026'],
    ['vacío', ''],
  ])('rechaza %s', (_name, value) => {
    expect(isIsoDate(value)).toBe(false);
  });

  it('rechaza lo que no es un texto', () => {
    for (const value of [20260302, null, undefined, new Date(), {}]) {
      expect(isIsoDate(value)).toBe(false);
    }
  });
});

describe('todayForUser y dateInZone', () => {
  it('con una zona indicada, "hoy" es el de esa zona, no el de UTC', () => {
    // 03:00 UTC del 2 de marzo son las 22:00 del 1 de marzo en UTC-5.
    expect(todayForUser(new Date('2026-03-02T03:00:00Z'), 'America/Bogota')).toBe('2026-03-01');
    // Justo a las 05:00 UTC ya es el día 2 en UTC-5.
    expect(todayForUser(new Date('2026-03-02T04:59:59Z'), 'America/Bogota')).toBe('2026-03-01');
    expect(todayForUser(new Date('2026-03-02T05:00:00Z'), 'America/Bogota')).toBe('2026-03-02');
    expect(todayForUser(new Date('2026-03-02T05:00:00Z'), 'UTC')).toBe('2026-03-02');
  });

  it('dateInZone usa la zona indicada', () => {
    const instant = new Date('2026-03-02T23:30:00Z');
    expect(dateInZone(instant, 'UTC')).toBe('2026-03-02');
    expect(dateInZone(instant, 'Asia/Tokyo')).toBe('2026-03-03');
    expect(dateInZone(instant, 'America/New_York')).toBe('2026-03-02');
  });

  describe('sin indicar la zona: la del sistema (TZ del proceso)', () => {
    afterEach(() => {
      delete process.env['TZ'];
    });
    useTimeZone('America/Bogota');

    it('systemTimeZone sigue la variable TZ en cada llamada', () => {
      process.env['TZ'] = 'America/Bogota';
      expect(systemTimeZone()).toBe('America/Bogota');
      process.env['TZ'] = 'Asia/Tokyo';
      expect(systemTimeZone()).toBe('Asia/Tokyo');
      process.env['TZ'] = 'UTC';
      expect(['UTC', 'Etc/UTC']).toContain(systemTimeZone());
    });

    it('a las 00:30 locales en UTC-5 hoy es el día local, y a las 23:30 locales también', () => {
      process.env['TZ'] = 'America/Bogota';
      // 00:30 del 1 de abril en UTC-5 son las 05:30 UTC del mismo día.
      expect(todayForUser(new Date('2026-04-01T05:30:00Z'))).toBe('2026-04-01');
      // 23:30 del 1 de abril en UTC-5 son las 04:30 UTC del 2: en UTC ya sería mañana.
      expect(todayForUser(new Date('2026-04-02T04:30:00Z'))).toBe('2026-04-01');
    });

    it('la misma hora da otro día en otra zona del sistema', () => {
      const instant = new Date('2026-04-01T20:00:00Z');
      process.env['TZ'] = 'America/Bogota';
      expect(todayForUser(instant)).toBe('2026-04-01');
      process.env['TZ'] = 'Asia/Tokyo';
      expect(todayForUser(instant)).toBe('2026-04-02');
    });
  });
});

describe('dateOnly y formatDateOnly', () => {
  it('son inversas y usan UTC', () => {
    const date = dateOnly('2026-03-02');
    expect(date.toISOString()).toBe('2026-03-02T00:00:00.000Z');
    expect(formatDateOnly(date)).toBe('2026-03-02');
    expect(formatDateOnly(new Date('2026-03-02T23:59:59.999Z'))).toBe('2026-03-02');
  });
});

describe('formatLongDate', () => {
  it('escribe la fecha para leerla: día sin ceros, mes en minúscula y año', () => {
    expect(formatLongDate('2026-03-01')).toBe('1 de marzo de 2026');
    expect(formatLongDate('2026-02-10')).toBe('10 de febrero de 2026');
    expect(formatLongDate('1970-01-01')).toBe('1 de enero de 1970');
  });

  it('los doce meses', () => {
    const names = [
      'enero',
      'febrero',
      'marzo',
      'abril',
      'mayo',
      'junio',
      'julio',
      'agosto',
      'septiembre',
      'octubre',
      'noviembre',
      'diciembre',
    ];
    names.forEach((name, index) => {
      const month = String(index + 1).padStart(2, '0');
      expect(formatLongDate(`2025-${month}-15`)).toBe(`15 de ${name} de 2025`);
    });
  });

  it('no depende de la zona horaria del proceso', () => {
    const previous = process.env['TZ'];
    try {
      for (const zone of ['Pacific/Auckland', 'America/Lima', 'UTC']) {
        process.env['TZ'] = zone;
        expect(formatLongDate('2026-12-31')).toBe('31 de diciembre de 2026');
        expect(formatLongDate('2026-01-01')).toBe('1 de enero de 2026');
      }
    } finally {
      if (previous === undefined) delete process.env['TZ'];
      else process.env['TZ'] = previous;
    }
  });

  it('lo que no es una fecha real se devuelve tal cual', () => {
    for (const value of ['2026-02-30', '2026-3-2', 'ayer', '']) {
      expect(formatLongDate(value)).toBe(value);
    }
  });
});
