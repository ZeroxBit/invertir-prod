import { fromCandles, macd, rsi, sma, stochastic } from '@invertir/indicators';
import type { Timeframe } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import { makeCandle, syntheticCandles, utc } from '../test-helpers';
import { computeIndicator } from './compute';
import { defaultParams } from './definitions';
import { INDICATOR_KINDS, type IndicatorKind } from './types';

const CANDLES = syntheticCandles(300, utc(2026, 1, 5, 14, 30), 300);
const DATA = fromCandles(CANDLES);
const TIMES = CANDLES.map((candle) => candle.time);

const instance = (kind: IndicatorKind, params = defaultParams(kind)) => ({
  id: `${kind}-1`,
  kind,
  params,
  slot: 0,
});
const run = (kind: IndicatorKind, params?: Record<string, number>, interval: Timeframe = '5m') =>
  computeIndicator(instance(kind, params), DATA, TIMES, interval);

describe('computeIndicator', () => {
  it.each(INDICATOR_KINDS.filter((kind) => kind !== 'vwap'))(
    '%s: cada serie tiene la longitud de las velas, con null al arrancar',
    (kind) => {
      const output = run(kind, undefined, '1d');
      expect(output).not.toBeNull();
      for (const line of output?.lines ?? []) {
        expect(line.values).toHaveLength(CANDLES.length);
        expect(line.key).toBeTruthy();
      }
    },
  );

  it('usa @invertir/indicators sobre los cierres: SMA, RSI, MACD y estocástico', () => {
    expect(run('sma', { period: 20 })?.lines[0]?.values).toEqual(sma(DATA.close, 20));
    expect(run('rsi')?.lines[0]?.values).toEqual(rsi(DATA.close, 14));

    const result = macd(DATA.close, 12, 26, 9);
    const lines = run('macd')?.lines ?? [];
    expect(lines.map((line) => line.key)).toEqual(['histogram', 'macd', 'signal']);
    expect(lines[0]?.values).toEqual(result.histogram);
    expect(lines[1]?.values).toEqual(result.macd);
    expect(lines[2]?.values).toEqual(result.signal);

    const stoch = stochastic(DATA.high, DATA.low, DATA.close, 14, 3, 3);
    expect(run('stochastic')?.lines.map((line) => line.values)).toEqual([stoch.k, stoch.d]);
  });

  it('las líneas llevan su papel y su forma: histograma del MACD, bandas, SAR a puntos, ±DI', () => {
    const shapes = (kind: IndicatorKind) =>
      run(kind)?.lines.map((line) => `${line.label || line.key}:${line.role}:${line.shape}`);

    expect(shapes('macd')).toEqual([
      'Hist.:histogram:histogram',
      'MACD:primary:line',
      'Señal:secondary:line',
    ]);
    expect(shapes('bollinger')).toEqual([
      'Sup.:primary:line',
      'Med.:primary:dashed',
      'Inf.:primary:line',
    ]);
    expect(shapes('psar')).toEqual(['value:primary:dots']);
    expect(shapes('adx')).toEqual(['ADX:primary:line', '+DI:positive:line', '-DI:negative:line']);
    expect(shapes('bbp')).toEqual(['Alcista:positive:histogram', 'Bajista:negative:histogram']);
    expect(shapes('stochrsi')).toEqual(['%K:primary:line', '%D:secondary:line']);
  });

  it('los indicadores de una sola línea no llevan etiqueta de línea', () => {
    for (const kind of [
      'sma',
      'ema',
      'wma',
      'rsi',
      'atr',
      'cci',
      'williamsr',
      'roc',
      'obv',
      'uo',
    ] as const) {
      expect(run(kind)?.lines).toHaveLength(1);
      expect(run(kind)?.lines[0]?.label).toBe('');
    }
  });

  it('el OBV usa el volumen y el estocástico y el SAR, los máximos y mínimos', () => {
    const obv = run('obv')?.lines[0]?.values ?? [];
    expect(obv[0]).toBe(CANDLES[0]?.volume);
    const sar = run('psar')?.lines[0]?.values ?? [];
    expect(sar[0]).toBeNull();
    expect(sar[1]).not.toBeNull();
  });

  describe('VWAP', () => {
    it('no se calcula con velas diarias, semanales ni mensuales (devuelve null)', () => {
      for (const interval of ['1d', '1w', '1M'] as const) {
        expect(run('vwap', undefined, interval)).toBeNull();
      }
    });

    it('en intradía se reinicia cada día (UTC)', () => {
      // Dos jornadas de 3 velas: la primera vela de la segunda es su propio VWAP.
      const day1 = utc(2026, 3, 2, 14, 30);
      const day2 = utc(2026, 3, 3, 14, 30);
      const candles = [
        makeCandle(day1, { high: 12, low: 8, close: 10, volume: 100 }),
        makeCandle(day1 + 300, { high: 22, low: 18, close: 20, volume: 100 }),
        makeCandle(day2, { high: 32, low: 28, close: 30, volume: 100 }),
        makeCandle(day2 + 300, { high: 42, low: 38, close: 40, volume: 300 }),
      ];
      const output = computeIndicator(
        instance('vwap'),
        fromCandles(candles),
        candles.map((candle) => candle.time),
        '5m',
      );

      const values = output?.lines[0]?.values;
      expect(values?.[0]).toBeCloseTo(10, 10); // (12+8+10)/3
      expect(values?.[1]).toBeCloseTo(15, 10); // (10 + 20) / 2
      expect(values?.[2]).toBeCloseTo(30, 10); // se reinicia con el día
      expect(values?.[3]).toBeCloseTo((30 * 100 + 40 * 300) / 400, 10);
    });

    it('con volumen 0 no hay valores (null), no ceros', () => {
      const flat = CANDLES.map((candle) => ({ ...candle, volume: 0 }));
      const output = computeIndicator(
        instance('vwap'),
        fromCandles(flat),
        flat.map((candle) => candle.time),
        '5m',
      );
      expect(output?.lines[0]?.values.every((value) => value === null)).toBe(true);
    });
  });

  it('con menos velas que el periodo, todo es null (sin ceros falsos)', () => {
    const short = CANDLES.slice(0, 5);
    const output = computeIndicator(
      instance('sma', { period: 20 }),
      fromCandles(short),
      short.map((candle) => candle.time),
      '5m',
    );
    expect(output?.lines[0]?.values).toEqual([null, null, null, null, null]);
  });

  it('sin velas devuelve series vacías', () => {
    const output = computeIndicator(instance('rsi'), fromCandles([]), [], '5m');
    expect(output?.lines[0]?.values).toEqual([]);
  });

  it('calcula todos los indicadores de 5000 velas en un tiempo razonable (<1 s)', () => {
    const big = syntheticCandles(5000, utc(2026, 1, 5, 14, 30), 300);
    const data = fromCandles(big);
    const times = big.map((candle) => candle.time);
    const start = performance.now();
    for (const kind of INDICATOR_KINDS) {
      computeIndicator(instance(kind), data, times, '5m');
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
