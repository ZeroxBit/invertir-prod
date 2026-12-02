import { fromCandles } from '@invertir/indicators';
import { describe, expect, it } from 'vitest';
import { syntheticCandles, utc } from '../test-helpers';
import { computeIndicator } from './compute';
import {
  DEFINITIONS,
  candlesPerDay,
  defaultParams,
  formatIndicatorValue,
  indicatorName,
  isApplicable,
  validateParams,
} from './definitions';
import { INDICATOR_KINDS, OVERLAY_KINDS, PANEL_KINDS, type IndicatorKind } from './types';

const CANDLES = syntheticCandles(400, utc(2026, 1, 5, 14, 30), 300);
const DATA = fromCandles(CANDLES);
const TIMES = CANDLES.map((candle) => candle.time);

/** Posición de la primera vela con valor de una serie, o -1 si no tiene. */
const firstValue = (values: (number | null)[]): number =>
  values.findIndex((value) => value !== null);

describe('catálogo', () => {
  it('hay una definición por cada indicador del menú, 6 superpuestos y 12 con panel', () => {
    expect(OVERLAY_KINDS).toHaveLength(6);
    expect(PANEL_KINDS).toHaveLength(12);
    for (const kind of INDICATOR_KINDS) expect(DEFINITIONS[kind].kind).toBe(kind);
  });

  it('los parámetros por defecto son los de @invertir/indicators y del plan', () => {
    expect(defaultParams('sma')).toEqual({ period: 20 });
    expect(defaultParams('ema')).toEqual({ period: 20 });
    expect(defaultParams('wma')).toEqual({ period: 20 });
    expect(defaultParams('bollinger')).toEqual({ period: 20, mult: 2 });
    expect(defaultParams('vwap')).toEqual({});
    expect(defaultParams('psar')).toEqual({ step: 0.02, max: 0.2 });
    expect(defaultParams('rsi')).toEqual({ period: 14 });
    expect(defaultParams('macd')).toEqual({ fast: 12, slow: 26, signal: 9 });
    expect(defaultParams('stochastic')).toEqual({ kPeriod: 14, kSmooth: 3, dSmooth: 3 });
    expect(defaultParams('stochrsi')).toEqual({
      rsiPeriod: 14,
      stochPeriod: 14,
      kSmooth: 3,
      dSmooth: 3,
    });
    expect(defaultParams('atr')).toEqual({ period: 14 });
    expect(defaultParams('adx')).toEqual({ period: 14 });
    expect(defaultParams('cci')).toEqual({ period: 14 });
    expect(defaultParams('williamsr')).toEqual({ period: 14 });
    expect(defaultParams('roc')).toEqual({ period: 10 });
    expect(defaultParams('obv')).toEqual({});
    expect(defaultParams('uo')).toEqual({ p1: 7, p2: 14, p3: 28 });
    expect(defaultParams('bbp')).toEqual({ period: 13 });
  });

  it('los valores por defecto superan su propia validación', () => {
    for (const kind of INDICATOR_KINDS) {
      expect(validateParams(kind, defaultParams(kind))).toEqual({
        ok: true,
        params: defaultParams(kind),
      });
    }
  });

  it('las líneas de referencia de cada panel son las del encargo', () => {
    const lines = (kind: IndicatorKind) => DEFINITIONS[kind].referenceLines;
    expect(lines('rsi')).toEqual([30, 70]);
    expect(lines('stochastic')).toEqual([20, 80]);
    expect(lines('stochrsi')).toEqual([20, 80]);
    expect(lines('cci')).toEqual([-100, 100]);
    expect(lines('williamsr')).toEqual([-20, -80]);
    expect(lines('roc')).toEqual([0]);
    expect(lines('uo')).toEqual([30, 70]);
    for (const kind of ['macd', 'atr', 'adx', 'obv', 'bbp'] as const)
      expect(lines(kind)).toEqual([]);
    for (const kind of OVERLAY_KINDS) expect(lines(kind)).toEqual([]);
  });

  it('los osciladores acotados tienen el eje fijo', () => {
    expect(DEFINITIONS.rsi.fixedRange).toEqual({ min: 0, max: 100 });
    expect(DEFINITIONS.stochastic.fixedRange).toEqual({ min: 0, max: 100 });
    expect(DEFINITIONS.williamsr.fixedRange).toEqual({ min: -100, max: 0 });
    expect(DEFINITIONS.macd.fixedRange).toBeNull();
  });
});

describe('indicatorName', () => {
  it('nombre con parámetros: SMA 20, MACD 12, 26, 9, VWAP', () => {
    expect(indicatorName({ kind: 'sma', params: { period: 20 } })).toBe('SMA 20');
    expect(indicatorName({ kind: 'macd', params: defaultParams('macd') })).toBe('MACD 12, 26, 9');
    expect(indicatorName({ kind: 'bollinger', params: { period: 20, mult: 2.5 } })).toBe(
      'Bollinger 20, 2.5',
    );
    expect(indicatorName({ kind: 'psar', params: defaultParams('psar') })).toBe(
      'Parabolic SAR 0.02, 0.2',
    );
    expect(indicatorName({ kind: 'stochastic', params: defaultParams('stochastic') })).toBe(
      'Estocástico 14, 3, 3',
    );
    expect(indicatorName({ kind: 'vwap', params: {} })).toBe('VWAP');
    expect(indicatorName({ kind: 'obv', params: {} })).toBe('OBV');
  });
});

describe('validateParams', () => {
  it('acepta valores dentro de rango y descarta los parámetros desconocidos', () => {
    expect(validateParams('sma', { period: 50, ruido: 3 })).toEqual({
      ok: true,
      params: { period: 50 },
    });
    expect(validateParams('bollinger', { period: 20, mult: 2.5 })).toEqual({
      ok: true,
      params: { period: 20, mult: 2.5 },
    });
  });

  it('exige números finitos', () => {
    for (const bad of [undefined, null, '20', Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = validateParams('sma', { period: bad });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors.period).toBe('Periodo debe ser un número');
    }
  });

  it('exige enteros donde toca', () => {
    const result = validateParams('rsi', { period: 14.5 });
    expect(result).toEqual({ ok: false, errors: { period: 'Periodo debe ser un número entero' } });
    expect(validateParams('bollinger', { period: 20, mult: 2.25 }).ok).toBe(true);
  });

  it('exige el rango de cada parámetro', () => {
    expect(validateParams('sma', { period: 1 })).toEqual({
      ok: false,
      errors: { period: 'Periodo debe estar entre 2 y 400' },
    });
    expect(validateParams('sma', { period: 401 }).ok).toBe(false);
    expect(validateParams('sma', { period: 400 }).ok).toBe(true);
    expect(validateParams('bollinger', { period: 20, mult: 0 }).ok).toBe(false);
    expect(validateParams('bollinger', { period: 20, mult: 10.1 }).ok).toBe(false);
    expect(validateParams('roc', { period: 1 }).ok).toBe(true);
    expect(validateParams('roc', { period: 0 }).ok).toBe(false);
  });

  it('informa de todos los campos con error a la vez', () => {
    const result = validateParams('macd', { fast: 0, slow: 'x', signal: 9 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(['fast', 'slow']);
  });

  it('reglas entre parámetros: MACD rápida < lenta, SAR máximo >= paso, UO corto < medio < largo', () => {
    expect(validateParams('macd', { fast: 26, slow: 12, signal: 9 })).toEqual({
      ok: false,
      errors: { fast: 'La media rápida debe ser menor que la lenta' },
    });
    expect(validateParams('macd', { fast: 12, slow: 12, signal: 9 }).ok).toBe(false);
    expect(validateParams('psar', { step: 0.2, max: 0.1 })).toEqual({
      ok: false,
      errors: { max: 'El máximo no puede ser menor que el paso' },
    });
    expect(validateParams('psar', { step: 0.1, max: 0.1 }).ok).toBe(true);
    expect(validateParams('uo', { p1: 7, p2: 7, p3: 28 }).ok).toBe(false);
    expect(validateParams('uo', { p1: 5, p2: 10, p3: 20 }).ok).toBe(true);
  });

  it('quita los artefactos del coma flotante', () => {
    const result = validateParams('bollinger', { period: 20, mult: 0.1 + 0.2 });
    expect(result).toEqual({ ok: true, params: { period: 20, mult: 0.3 } });
  });
});

describe('isApplicable y VWAP', () => {
  it('el VWAP solo se aplica con velas intradía', () => {
    for (const interval of ['1m', '5m', '15m', '30m', '1h', '4h'] as const) {
      expect(isApplicable('vwap', interval)).toBe(true);
    }
    for (const interval of ['1d', '1w', '1M'] as const) {
      expect(isApplicable('vwap', interval)).toBe(false);
    }
    expect(isApplicable('sma', '1d')).toBe(true);
  });

  it('velas de una jornada de 24 h', () => {
    expect(candlesPerDay('5m')).toBe(288);
    expect(candlesPerDay('1h')).toBe(24);
    expect(candlesPerDay('4h')).toBe(6);
  });
});

describe('firstValid coincide con lo que calcula @invertir/indicators', () => {
  const variants: Array<[IndicatorKind, Record<string, number>]> = [
    ...INDICATOR_KINDS.map((kind): [IndicatorKind, Record<string, number>] => [
      kind,
      { ...defaultParams(kind) },
    ]),
    ['sma', { period: 5 }],
    ['rsi', { period: 5 }],
    ['macd', { fast: 5, slow: 10, signal: 3 }],
    ['stochastic', { kPeriod: 5, kSmooth: 2, dSmooth: 4 }],
    ['stochrsi', { rsiPeriod: 6, stochPeriod: 5, kSmooth: 2, dSmooth: 2 }],
    ['adx', { period: 7 }],
    ['uo', { p1: 3, p2: 6, p3: 9 }],
    ['bbp', { period: 5 }],
  ];

  it.each(variants)('%s %j', (kind, params) => {
    const output = computeIndicator({ id: `${kind}-1`, kind, params, slot: 0 }, DATA, TIMES, '5m');
    expect(output).not.toBeNull();
    // La primera posición con TODAS las líneas con valor.
    const firsts = (output?.lines ?? []).map((line) => firstValue(line.values));
    expect(Math.max(...firsts)).toBe(DEFINITIONS[kind].firstValid(params));
  });
});

describe('formatIndicatorValue', () => {
  it('precios con los decimales del instrumento, osciladores con 2 y OBV en volumen', () => {
    expect(formatIndicatorValue('sma', 353.2, 2)).toBe('353.20');
    expect(formatIndicatorValue('sma', 1.08542, 5)).toBe('1.08542');
    expect(formatIndicatorValue('rsi', 62.3456, 5)).toBe('62.35');
    expect(formatIndicatorValue('obv', 12_345_678, 2).replaceAll(' ', ' ')).toBe('12.3 M');
    expect(formatIndicatorValue('macd', 0.0123, 5)).toBe('0.01230');
  });

  it('sin valor muestra un guion', () => {
    expect(formatIndicatorValue('sma', null, 2)).toBe('—');
    expect(formatIndicatorValue('sma', undefined, 2)).toBe('—');
    expect(formatIndicatorValue('rsi', Number.NaN, 2)).toBe('—');
  });
});
