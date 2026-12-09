import { describe, expect, it } from 'vitest';
import {
  fiscalPeriodLabel,
  formatEps,
  formatRevenue,
  hasFigures,
  hourTitle,
  nextEarningsLabel,
  surpriseDisplay,
} from './format';
import { makeEarning } from './test-fixtures';

describe('hourTitle', () => {
  it('nombra cada momento de la sesión', () => {
    expect(hourTitle('bmo')).toBe('Antes de la apertura');
    expect(hourTitle('dmh')).toBe('Durante la sesión');
    expect(hourTitle('amc')).toBe('Tras el cierre');
    expect(hourTitle(null)).toBe('Sin hora confirmada');
  });
});

describe('fiscalPeriodLabel', () => {
  it('trimestre y año: T2 2027', () => {
    expect(fiscalPeriodLabel({ fiscalQuarter: 2, fiscalYear: 2027 })).toBe('T2 2027');
  });

  it('sin trimestre, FY; sin año, solo el trimestre; sin nada, raya', () => {
    expect(fiscalPeriodLabel({ fiscalQuarter: null, fiscalYear: 2027 })).toBe('FY 2027');
    expect(fiscalPeriodLabel({ fiscalQuarter: 4, fiscalYear: null })).toBe('T4');
    expect(fiscalPeriodLabel({ fiscalQuarter: null, fiscalYear: null })).toBe('—');
  });
});

describe('cifras', () => {
  it('el BPA lleva dos decimales y los ingresos van en formato compacto', () => {
    expect(formatEps(1.3)).toBe('1.30');
    expect(formatEps(-0.45)).toBe('-0.45');
    expect(formatRevenue(94_500_000_000)).toBe('94.5\u00a0mil\u00a0M');
    expect(formatRevenue(812_000_000)).toBe('812\u00a0M');
  });

  it('sin dato, raya', () => {
    expect(formatEps(null)).toBe('—');
    expect(formatRevenue(null)).toBe('—');
  });
});

describe('surpriseDisplay', () => {
  it('mejor que lo esperado: positiva y verde', () => {
    expect(surpriseDisplay(1.3, 1.2)).toEqual({ text: '+8.3%', tone: 'positive' });
  });

  it('peor que lo esperado: negativa y roja', () => {
    expect(surpriseDisplay(1.0, 1.2)).toEqual({ text: '-16.7%', tone: 'negative' });
  });

  it('con un estimado NEGATIVO, perder menos de lo esperado es positivo (verde)', () => {
    // Se esperaba perder 1,00 y se perdió 0,50: mejor, +50 %.
    expect(surpriseDisplay(-0.5, -1)).toEqual({ text: '+50.0%', tone: 'positive' });
  });

  it('con un estimado negativo, perder más de lo esperado es negativo (rojo)', () => {
    // Se esperaba perder 0,50 y se perdió 1,00: peor, -100 %.
    expect(surpriseDisplay(-1, -0.5)).toEqual({ text: '-100%', tone: 'negative' });
  });

  it('pasar de pérdida esperada a ganancia es positivo', () => {
    expect(surpriseDisplay(0.2, -0.4)?.tone).toBe('positive');
    expect(surpriseDisplay(0.2, -0.4)?.text).toBe('+150%');
  });

  it('a partir del 100 % no lleva decimales', () => {
    expect(surpriseDisplay(11, 1)?.text).toBe('+1,000%');
    expect(surpriseDisplay(1.95, 1)?.text).toBe('+95.0%');
  });

  it('igual a lo esperado, o tan cerca que se ve como 0, es neutra', () => {
    expect(surpriseDisplay(1.2, 1.2)).toEqual({ text: '0.0%', tone: 'neutral' });
    expect(surpriseDisplay(1.2001, 1.2)?.tone).toBe('neutral');
  });

  it('sin real, sin estimado o con estimado 0 no hay sorpresa', () => {
    expect(surpriseDisplay(null, 1)).toBeNull();
    expect(surpriseDisplay(1, null)).toBeNull();
    expect(surpriseDisplay(1, 0)).toBeNull();
  });

  it('funciona igual con los ingresos', () => {
    expect(surpriseDisplay(96.1e9, 94.5e9)).toEqual({ text: '+1.7%', tone: 'positive' });
  });
});

describe('nextEarningsLabel', () => {
  it('con hora: la fecha y el momento en minúscula', () => {
    expect(nextEarningsLabel({ date: '2027-01-27', hour: 'amc' })).toBe(
      '27 ene 2027 · tras el cierre',
    );
    expect(nextEarningsLabel({ date: '2027-01-27', hour: 'bmo' })).toBe(
      '27 ene 2027 · antes de la apertura',
    );
    expect(nextEarningsLabel({ date: '2027-01-27', hour: 'dmh' })).toBe(
      '27 ene 2027 · durante la sesión',
    );
  });

  it('sin hora confirmada: solo la fecha', () => {
    expect(nextEarningsLabel({ date: '2027-01-27', hour: null })).toBe('27 ene 2027');
  });

  it('no desplaza el día: el 1 de enero y el 31 de diciembre siguen siendo ellos', () => {
    expect(nextEarningsLabel({ date: '2027-01-01', hour: null })).toBe('1 ene 2027');
    expect(nextEarningsLabel({ date: '2026-12-31', hour: null })).toBe('31 dic 2026');
  });
});

describe('hasFigures', () => {
  it('basta una cifra, estimada o real, de BPA o de ingresos', () => {
    const none = {
      epsEstimate: null,
      epsActual: null,
      revenueEstimate: null,
      revenueActual: null,
    };
    expect(hasFigures(makeEarning('A', none))).toBe(false);
    expect(hasFigures(makeEarning('A', { ...none, epsEstimate: 0 }))).toBe(true);
    expect(hasFigures(makeEarning('A', { ...none, epsActual: -1 }))).toBe(true);
    expect(hasFigures(makeEarning('A', { ...none, revenueEstimate: 1 }))).toBe(true);
    expect(hasFigures(makeEarning('A', { ...none, revenueActual: 1 }))).toBe(true);
  });
});
