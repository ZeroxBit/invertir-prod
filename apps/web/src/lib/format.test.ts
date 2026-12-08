import { describe, expect, it } from 'vitest';
import {
  NO_VALUE,
  formatChange,
  formatDateTime,
  formatNumber,
  formatPercent,
  formatPrice,
  formatSessionDate,
  formatTime,
  formatVolume,
  inferInstrumentType,
  priceDecimals,
} from './format';

const NBSP = ' ';

describe('formatPrice', () => {
  it('muestra las acciones y los ETF con 2 decimales y la divisa (es-MX)', () => {
    expect(formatPrice(1234.5, 'USD', { type: 'stock' })).toBe(`USD${NBSP}1,234.50`);
    expect(formatPrice(99.999, 'USD', { type: 'etf' })).toBe(`USD${NBSP}100.00`);
    expect(formatPrice(1234.5, 'MXN')).toBe('$1,234.50');
  });

  it('muestra GBX (peniques) como número y " GBX", sin pasar por Intl', () => {
    expect(formatPrice(61531.5, 'GBX', { type: 'etf', symbol: 'CSPX.L' })).toBe(
      `61,531.50${NBSP}GBX`,
    );
    expect(formatPrice(54.2, 'GBp')).toBe(`54.20${NBSP}GBX`);
  });

  it('muestra las divisas sin divisa y con 5 decimales por debajo de 10 y 4 desde 10', () => {
    expect(formatPrice(1.084234, 'USD', { type: 'forex' })).toBe('1.08423');
    expect(formatPrice(17.45213, 'MXN', { symbol: 'USD/MXN', type: 'forex' })).toBe('17.4521');
    expect(formatPrice(150.1234, 'JPY', { symbol: 'USD/JPY' })).toBe('150.1234');
  });

  it('deduce que un par con barra es una divisa o una cripto por su símbolo', () => {
    expect(formatPrice(1.0842, 'USD', { symbol: 'EUR/USD' })).toBe('1.08420');
    expect(formatPrice(67123.456, 'USD', { symbol: 'BTC/USD' })).toBe(`USD${NBSP}67,123.46`);
  });

  it('da a las criptos 2 decimales desde 1 y más por debajo de 1', () => {
    expect(formatPrice(2.5, 'USD', { type: 'crypto' })).toBe(`USD${NBSP}2.50`);
    expect(formatPrice(0.5234, 'USD', { type: 'crypto' })).toBe(`USD${NBSP}0.5234`);
    expect(formatPrice(0.00123456, 'USD', { type: 'crypto' })).toBe(`USD${NBSP}0.001235`);
    expect(formatPrice(0.0000123456, 'USD', { type: 'crypto' })).toBe(`USD${NBSP}0.00001235`);
  });

  it('el tipo manda sobre el símbolo', () => {
    expect(formatPrice(1.5, 'USD', { symbol: 'EUR/USD', type: 'crypto' })).toBe(`USD${NBSP}1.50`);
  });

  it('no lanza error con una divisa que Intl no acepta', () => {
    expect(formatPrice(10, 'XX')).toBe(`10.00${NBSP}XX`);
    expect(formatPrice(10, 'no-valida')).toBe(`10.00${NBSP}NO-VALIDA`);
  });

  it('sin divisa muestra solo el número y sin valor muestra una raya', () => {
    expect(formatPrice(10, undefined)).toBe('10.00');
    expect(formatPrice(10, 'USD', { type: 'stock' })).toBe(`USD${NBSP}10.00`);
    expect(formatPrice(null, 'USD')).toBe(NO_VALUE);
    expect(formatPrice(undefined, 'USD')).toBe(NO_VALUE);
    expect(formatPrice(Number.NaN, 'USD')).toBe(NO_VALUE);
  });
});

describe('priceDecimals e inferInstrumentType', () => {
  it('elige los decimales por tipo', () => {
    expect(priceDecimals(1.08, { type: 'forex' })).toBe(5);
    expect(priceDecimals(150, { type: 'forex' })).toBe(4);
    expect(priceDecimals(12, { type: 'crypto' })).toBe(2);
    expect(priceDecimals(0.5, { type: 'crypto' })).toBe(4);
    expect(priceDecimals(180, { type: 'stock' })).toBe(2);
    expect(priceDecimals(180)).toBe(2);
  });

  it('reconoce los pares de divisas y de cripto', () => {
    expect(inferInstrumentType('EUR/USD')).toBe('forex');
    expect(inferInstrumentType('usd/mxn')).toBe('forex');
    expect(inferInstrumentType('BTC/USD')).toBe('crypto');
    expect(inferInstrumentType('AAPL')).toBeUndefined();
    expect(inferInstrumentType(undefined)).toBeUndefined();
  });
});

describe('formatChange', () => {
  it('lleva signo explícito, y el cero va sin signo', () => {
    expect(formatChange(1.234)).toBe('+1.23');
    expect(formatChange(-0.456)).toBe('-0.46');
    expect(formatChange(0)).toBe('0.00');
  });

  it('usa los decimales del precio de referencia', () => {
    expect(formatChange(0.00123, { price: 1.0842, type: 'forex' })).toBe('+0.00123');
    expect(formatChange(-0.0213, { price: 17.45, symbol: 'USD/MXN' })).toBe('-0.0213');
    expect(formatChange(1.5, { decimals: 0 })).toBe('+2');
  });

  it('sin valor muestra una raya', () => {
    expect(formatChange(null)).toBe(NO_VALUE);
  });
});

describe('formatPercent', () => {
  it('formatea en es-MX con signo y 2 decimales (el valor ya está en porcentaje)', () => {
    expect(formatPercent(0.66)).toBe('+0.66%');
    expect(formatPercent(-1.5)).toBe('-1.50%');
    expect(formatPercent(0)).toBe('0.00%');
  });

  it('admite quitar el signo y cambiar los decimales', () => {
    expect(formatPercent(12.345, { signed: false, decimals: 1 })).toBe('12.3%');
  });

  it('sin valor muestra una raya', () => {
    expect(formatPercent(undefined)).toBe(NO_VALUE);
  });
});

describe('formatVolume', () => {
  it('abrevia con mil, M, mil M y B (es-MX)', () => {
    expect(formatVolume(999)).toBe('999');
    expect(formatVolume(1234)).toBe(`1.2${NBSP}mil`);
    expect(formatVolume(1_200_000)).toBe(`1.2${NBSP}M`);
    expect(formatVolume(45_678_901)).toBe(`45.7${NBSP}M`);
    expect(formatVolume(34_500_000_000)).toBe(`34.5${NBSP}mil${NBSP}M`);
    expect(formatVolume(2_500_000_000_000)).toBe(`2.5${NBSP}B`);
  });

  it('no deja "1000 mil" al redondear: pasa a la unidad siguiente', () => {
    expect(formatVolume(999_950)).toBe(`1${NBSP}M`);
  });

  it('quita el decimal cuando es cero y sin valor muestra una raya', () => {
    expect(formatVolume(2_000_000)).toBe(`2${NBSP}M`);
    expect(formatVolume(null)).toBe(NO_VALUE);
  });
});

describe('formatNumber', () => {
  it('agrupa los miles y recorta a 2 decimales', () => {
    expect(formatNumber(1234567.891)).toBe('1,234,567.89');
    expect(formatNumber(12.5)).toBe('12.5');
    expect(formatNumber(3, { decimals: 2 })).toBe('3.00');
    expect(formatNumber(null)).toBe(NO_VALUE);
  });
});

describe('fechas', () => {
  it('formatSessionDate usa UTC: la sesión del 30 de noviembre no se corre al día 29', () => {
    const time = Date.UTC(2026, 10, 30) / 1000;
    expect(formatSessionDate(time)).toBe('30 nov 2026');
    expect(formatSessionDate('2026-11-30T00:00:00Z')).toBe('30 nov 2026');
  });

  it('formatDateTime usa por defecto UTC (no una zona "local" fija), en 24 horas', () => {
    expect(formatDateTime('2026-11-30T20:35:00Z')).toBe('30 nov 2026, 20:35');
    expect(formatDateTime('2026-11-30T20:35:00Z', { showTimeZone: true })).toBe(
      '30 nov 2026, 20:35 UTC',
    );
  });

  it('formatDateTime admite otra zona y mostrarla', () => {
    expect(formatDateTime('2026-11-30T20:35:00Z', { timeZone: 'America/Mexico_City' })).toBe(
      '30 nov 2026, 14:35',
    );
    expect(
      formatDateTime('2026-11-30T20:35:00Z', {
        timeZone: 'America/Mexico_City',
        showTimeZone: true,
      }),
    ).toBe('30 nov 2026, 14:35 GMT-6');
  });

  it('formatTime muestra solo la hora', () => {
    expect(formatTime('2026-11-30T20:35:00Z')).toBe('20:35');
    expect(
      formatTime(Date.UTC(2026, 10, 30, 20, 35) / 1000, { timeZone: 'America/Mexico_City' }),
    ).toBe('14:35');
  });

  it('una fecha inválida muestra una raya', () => {
    expect(formatSessionDate('no es una fecha')).toBe(NO_VALUE);
    expect(formatDateTime('')).toBe(NO_VALUE);
    expect(formatTime(Number.NaN)).toBe(NO_VALUE);
  });
});
