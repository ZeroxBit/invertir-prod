import { describe, expect, it } from 'vitest';
import {
  TICK_DAY,
  TICK_MONTH,
  TICK_TIME,
  TICK_TIME_SECONDS,
  TICK_YEAR,
  formatCandleTime,
  formatCrosshairTime,
  formatTickMark,
} from './axis-format';
import { utc } from './test-helpers';

describe('formatTickMark', () => {
  const time = utc(2026, 12, 1, 8, 30);

  it('da las marcas del eje en es-MX, leyendo el time como UTC', () => {
    expect(formatTickMark(time, TICK_YEAR)).toBe('2026');
    expect(formatTickMark(time, TICK_MONTH)).toBe('dic');
    expect(formatTickMark(time, TICK_DAY)).toBe('1');
    expect(formatTickMark(time, TICK_TIME)).toBe('08:30');
    expect(formatTickMark(time + 15, TICK_TIME_SECONDS)).toBe('08:30:15');
  });

  it('devuelve null si no entiende el valor, para que la librería use el suyo', () => {
    expect(formatTickMark({ year: 2026, month: 12, day: 1 }, TICK_DAY)).toBeNull();
    expect(formatTickMark('2026-12-01', TICK_DAY)).toBeNull();
    expect(formatTickMark(time, 99)).toBeNull();
  });
});

describe('formatCrosshairTime', () => {
  it('intradía: fecha y hora (el time ya viene desplazado)', () => {
    expect(formatCrosshairTime(utc(2026, 12, 1, 8, 30), '5m')).toBe('1 dic 2026, 08:30');
  });

  it('1D y 1S: la fecha; 1M: mes y año', () => {
    expect(formatCrosshairTime(utc(2026, 12, 1), '1d')).toBe('1 dic 2026');
    expect(formatCrosshairTime(utc(2026, 11, 30), '1w')).toBe('30 nov 2026');
    expect(formatCrosshairTime(utc(2026, 12, 1), '1M')).toBe('dic 2026');
  });

  it('sin un número devuelve el guion', () => {
    expect(formatCrosshairTime(undefined, '1d')).toBe('—');
  });
});

describe('formatCandleTime', () => {
  it('intradía: la hora real en la zona indicada, con su abreviatura', () => {
    const open = utc(2026, 12, 1, 14, 30);
    expect(formatCandleTime(open, '30m', 'America/Mexico_City')).toBe('1 dic 2026, 08:30 GMT-6');
    expect(formatCandleTime(open, '30m', 'America/New_York')).toBe('1 dic 2026, 09:30 GMT-5');
  });

  it('las velas de fecha no dependen de la zona', () => {
    expect(formatCandleTime(utc(2026, 12, 1), '1d', 'America/Mexico_City')).toBe('1 dic 2026');
    expect(formatCandleTime(utc(2026, 12, 1), '1M', 'Asia/Tokyo')).toBe('dic 2026');
  });
});
