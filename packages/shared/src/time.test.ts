import { describe, expect, it } from 'vitest';

import { TIMEFRAMES } from './market';
import {
  INTRADAY_TIMEFRAMES,
  fromUnixSeconds,
  isIntraday,
  sessionDateToUnix,
  toUnixSeconds,
} from './time';

describe('toUnixSeconds', () => {
  it('convierte una fecha a segundos Unix', () => {
    expect(toUnixSeconds(new Date('1970-01-01T00:00:00Z'))).toBe(0);
    expect(toUnixSeconds(new Date('2026-11-30T00:00:00Z'))).toBe(1795996800);
  });

  it('descarta los milisegundos', () => {
    expect(toUnixSeconds(new Date('2026-11-30T00:00:00.999Z'))).toBe(1795996800);
  });

  it('devuelve NaN con una fecha inválida', () => {
    expect(toUnixSeconds(new Date('no es una fecha'))).toBeNaN();
  });
});

describe('fromUnixSeconds', () => {
  it('convierte segundos Unix a Date', () => {
    expect(fromUnixSeconds(0).toISOString()).toBe('1970-01-01T00:00:00.000Z');
    expect(fromUnixSeconds(1795996800).toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });

  it('es la inversa de toUnixSeconds', () => {
    const seconds = 1796123456;
    expect(toUnixSeconds(fromUnixSeconds(seconds))).toBe(seconds);
  });
});

describe('sessionDateToUnix', () => {
  it('devuelve las 00:00 UTC de la fecha de la sesión', () => {
    expect(sessionDateToUnix('2026-11-30')).toBe(1795996800);
    expect(sessionDateToUnix('2026-11-30')).toBe(Date.UTC(2026, 10, 30) / 1000);
    expect(sessionDateToUnix('1970-01-01')).toBe(0);
  });

  it('acepta el 29 de febrero de un año bisiesto', () => {
    expect(sessionDateToUnix('2028-02-29')).toBe(Date.UTC(2028, 1, 29) / 1000);
  });

  it.each([
    '',
    'abc',
    '2026-13-01',
    '2026-00-10',
    '2026-02-30',
    '2027-02-29',
    '2026-11-31',
    '2026-11-00',
    '2026-1-5',
    '26-11-30',
    '2026/11/30',
    '2026-11-30T00:00:00Z',
    ' 2026-11-30',
    '2026-11-30\n',
  ])('lanza un error con la fecha inválida %j', (value) => {
    expect(() => sessionDateToUnix(value)).toThrow(/Fecha de sesión inválida/);
  });
});

describe('isIntraday', () => {
  it.each(['1m', '5m', '15m', '30m', '1h', '4h'] as const)('%s es intradía', (tf) => {
    expect(isIntraday(tf)).toBe(true);
  });

  it.each(['1d', '1w', '1M'] as const)('%s no es intradía', (tf) => {
    expect(isIntraday(tf)).toBe(false);
  });

  it('INTRADAY_TIMEFRAMES son los intervalos de TIMEFRAMES anteriores a 1d', () => {
    expect(INTRADAY_TIMEFRAMES).toEqual(TIMEFRAMES.slice(0, TIMEFRAMES.indexOf('1d')));
  });
});
