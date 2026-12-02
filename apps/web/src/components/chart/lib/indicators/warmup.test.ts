import { describe, expect, it } from 'vitest';
import { defaultParams } from './definitions';
import type { IndicatorInstance, IndicatorKind } from './types';
import {
  WARMUP_MARGIN,
  WARMUP_TIERS,
  instanceWarmup,
  requiredWarmup,
  visibleStartIndex,
  warmupSeconds,
  warmupTier,
} from './warmup';

const instance = (kind: IndicatorKind, params = defaultParams(kind)): IndicatorInstance => ({
  id: `${kind}-1`,
  kind,
  params,
  slot: 0,
});

describe('instanceWarmup', () => {
  it('medias de ventana: el periodo menos 1 (sin convergencia)', () => {
    expect(instanceWarmup(instance('sma', { period: 200 }), '1d')).toBe(199);
    expect(instanceWarmup(instance('wma', { period: 20 }), '1d')).toBe(19);
    expect(instanceWarmup(instance('bollinger'), '1d')).toBe(19);
  });

  it('los indicadores recursivos piden además velas para converger', () => {
    // EMA: 19 + 3 × 20
    expect(instanceWarmup(instance('ema', { period: 20 }), '1d')).toBe(19 + 60);
    // RSI: 14 + 5 × 14
    expect(instanceWarmup(instance('rsi'), '1d')).toBe(14 + 70);
    // MACD: 25 + 8 de la señal, y 3 × la media lenta
    expect(instanceWarmup(instance('macd'), '1d')).toBe(33 + 78);
    // ADX: 27 + 5 × 14
    expect(instanceWarmup(instance('adx'), '1d')).toBe(27 + 70);
  });

  it('el VWAP necesita una jornada completa en intradía y nada en diario (no se calcula)', () => {
    expect(instanceWarmup(instance('vwap'), '5m')).toBe(288);
    expect(instanceWarmup(instance('vwap'), '1h')).toBe(24);
    expect(instanceWarmup(instance('vwap'), '1d')).toBe(0);
  });

  it('el OBV no necesita nada', () => {
    expect(instanceWarmup(instance('obv'), '1d')).toBe(0);
  });
});

describe('requiredWarmup', () => {
  it('sin indicadores no hay calentamiento', () => {
    expect(requiredWarmup([], '1d')).toBe(0);
    expect(requiredWarmup([instance('obv')], '1d')).toBe(0);
    expect(requiredWarmup([instance('vwap')], '1d')).toBe(0);
  });

  it('es el mayor de los activos más un margen', () => {
    const active = [
      instance('sma', { period: 50 }),
      instance('sma', { period: 200 }),
      instance('rsi'),
    ];
    expect(requiredWarmup(active, '1d')).toBe(199 + WARMUP_MARGIN);
  });

  it('SMA 50 + SMA 200 + Bollinger: 204 velas (escalón de 350)', () => {
    const active = [
      instance('sma', { period: 50 }),
      instance('sma', { period: 200 }),
      instance('bollinger'),
    ];
    expect(requiredWarmup(active, '1d')).toBe(204);
    expect(warmupTier(requiredWarmup(active, '1d'))).toBe(350);
  });
});

describe('warmupTier', () => {
  it('redondea hacia arriba al escalón siguiente', () => {
    expect(warmupTier(0)).toBe(0);
    expect(warmupTier(1)).toBe(60);
    expect(warmupTier(60)).toBe(60);
    expect(warmupTier(61)).toBe(150);
    expect(warmupTier(204)).toBe(350);
    expect(warmupTier(5000)).toBe(5000);
    expect(warmupTier(9999)).toBe(5000);
    expect(WARMUP_TIERS[WARMUP_TIERS.length - 1]).toBe(5000);
  });
});

describe('warmupSeconds', () => {
  it('velas por intervalo por un factor de huecos del mercado', () => {
    expect(warmupSeconds('5m', 100)).toBe(100 * 300 * 6);
    expect(warmupSeconds('1d', 100)).toBe(100 * 86_400 * 1.6);
    expect(warmupSeconds('1w', 10)).toBeCloseTo(10 * 604_800 * 1.1, 5);
    expect(warmupSeconds('1d', 0)).toBe(0);
  });
});

describe('visibleStartIndex', () => {
  const candles = Array.from({ length: 10 }, (_, i) => ({ time: 1000 + i * 100 }));

  it('con un from es la primera vela con time igual o posterior', () => {
    expect(visibleStartIndex(candles, { fromSeconds: 1300 })).toBe(3);
    expect(visibleStartIndex(candles, { fromSeconds: 1250 })).toBe(3);
    expect(visibleStartIndex(candles, { fromSeconds: 0 })).toBe(0);
  });

  it('si todas son anteriores al from, se enseña todo (0)', () => {
    expect(visibleStartIndex(candles, { fromSeconds: 99_999 })).toBe(0);
  });

  it('con "últimas N" es la posición que deja N velas visibles', () => {
    expect(visibleStartIndex(candles, { lastCount: 4 })).toBe(6);
    expect(visibleStartIndex(candles, { lastCount: 50 })).toBe(0);
  });

  it('sin especificación (Máx) se enseña todo', () => {
    expect(visibleStartIndex(candles, {})).toBe(0);
    expect(visibleStartIndex([], { lastCount: 5 })).toBe(0);
  });
});
