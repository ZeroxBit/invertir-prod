import { describe, expect, it } from 'vitest';

import {
  adx,
  atr,
  bollinger,
  cci,
  ema,
  macd,
  obv,
  parabolicSar,
  roc,
  rsi,
  sma,
  stochastic,
  ultimateOscillator,
  williamsR,
  wma,
  type OhlcvArrays,
  type Series,
} from '../src';
import {
  ALL_INDICATORS,
  expectFinite,
  firstIndex,
  random,
  syntheticOhlcv,
  type IndicatorCase,
} from './helpers';

const SEEDS = [1, 2, 3, 4, 5];

/** Aplica `f` a todos los campos de precio (no al volumen). */
function mapPrices(d: OhlcvArrays, f: (v: number) => number): OhlcvArrays {
  return {
    open: d.open.map(f),
    high: d.high.map(f),
    low: d.low.map(f),
    close: d.close.map(f),
    volume: d.volume,
  };
}

function expectClose(actual: Series, expected: Series, digits: number, label: string): void {
  expect(actual, label).toHaveLength(expected.length);
  expected.forEach((value, i) => {
    if (value === null) expect(actual[i], `${label}[${i}]`).toBeNull();
    else expect(actual[i]!, `${label}[${i}]`).toBeCloseTo(value, digits);
  });
}

/** Un valor por cada serie de un resultado de varias salidas. */
function outputs(run: IndicatorCase['run'], d: OhlcvArrays): [string, Series][] {
  return Object.entries(run(d));
}

describe('forma de la salida', () => {
  for (const seed of SEEDS) {
    it(`misma longitud, nulos solo al principio y valores finitos (semilla ${seed})`, () => {
      const d = syntheticOhlcv(300, seed);
      for (const { name, run } of ALL_INDICATORS) {
        for (const [key, series] of outputs(run, d)) {
          const label = `${name}.${key}`;
          expect(series, label).toHaveLength(300);
          const first = firstIndex(series);
          expect(first, label).toBeGreaterThanOrEqual(0);
          for (let i = 0; i < 300; i++) {
            if (i < first) expect(series[i], `${label}[${i}]`).toBeNull();
            else expect(series[i], `${label}[${i}]`).not.toBeNull();
          }
          expectFinite(series, label);
        }
      }
    });
  }
});

describe('causalidad: sin mirar al futuro', () => {
  it('añadir velas no cambia los valores ya calculados', () => {
    const d = syntheticOhlcv(300, 8);
    for (const cut of [60, 150, 299]) {
      const head: OhlcvArrays = {
        open: d.open.slice(0, cut),
        high: d.high.slice(0, cut),
        low: d.low.slice(0, cut),
        close: d.close.slice(0, cut),
        volume: d.volume.slice(0, cut),
      };
      for (const { name, run } of ALL_INDICATORS) {
        const full = run(d);
        const partial = run(head);
        for (const key of Object.keys(full)) {
          expect(full[key]!.slice(0, cut), `${name}.${key} @${cut}`).toEqual(partial[key]);
        }
      }
    }
  });
});

describe('límites de los osciladores', () => {
  for (const seed of SEEDS) {
    it(`cada oscilador respeta su rango (semilla ${seed})`, () => {
      const { high, low, close } = syntheticOhlcv(500, seed);
      const inRange = (series: Series, min: number, max: number, label: string) => {
        for (const value of series) {
          if (value === null) continue;
          expect(value, label).toBeGreaterThanOrEqual(min);
          expect(value, label).toBeLessThanOrEqual(max);
        }
      };
      inRange(rsi(close), 0, 100, 'rsi');
      const stoch = stochastic(high, low, close);
      inRange(stoch.k, 0, 100, 'stoch k');
      inRange(stoch.d, 0, 100, 'stoch d');
      inRange(williamsR(high, low, close), -100, 0, 'williams');
      inRange(ultimateOscillator(high, low, close), 0, 100, 'ultosc');
      const directional = adx(high, low, close);
      inRange(directional.adx, 0, 100, 'adx');
      inRange(directional.plusDi, 0, 100, '+di');
      inRange(directional.minusDi, 0, 100, '-di');
      inRange(atr(high, low, close), 0, Number.POSITIVE_INFINITY, 'atr');
    });

    it(`las bandas de Bollinger están ordenadas y la EMA queda dentro del rango (semilla ${seed})`, () => {
      const { close } = syntheticOhlcv(300, seed);
      const bands = bollinger(close);
      const trend = ema(close, 20);
      const min = Math.min(...close);
      const max = Math.max(...close);
      for (let i = 19; i < close.length; i++) {
        expect(bands.lower[i]!).toBeLessThanOrEqual(bands.middle[i]!);
        expect(bands.middle[i]!).toBeLessThanOrEqual(bands.upper[i]!);
        expect(trend[i]!).toBeGreaterThanOrEqual(min);
        expect(trend[i]!).toBeLessThanOrEqual(max);
      }
    });
  }

  it('el histograma del MACD es la línea menos la señal', () => {
    const { close } = syntheticOhlcv(300, 6);
    const result = macd(close);
    for (let i = 0; i < close.length; i++) {
      const histogram = result.histogram[i];
      if (histogram === null) expect(result.signal[i]).toBeNull();
      else expect(histogram).toBeCloseTo(result.macd[i]! - result.signal[i]!, 12);
    }
  });

  it('las variaciones del OBV son +volumen, −volumen o 0', () => {
    const { close, volume } = syntheticOhlcv(300, 7);
    const result = obv(close, volume);
    for (let i = 1; i < close.length; i++) {
      const step = result[i]! - result[i - 1]!;
      const expected =
        close[i]! > close[i - 1]! ? volume[i]! : close[i]! < close[i - 1]! ? -volume[i]! : 0;
      expect(step).toBe(expected);
    }
  });
});

describe('coinciden con definiciones directas (O(n·periodo))', () => {
  const d = syntheticOhlcv(400, 12);
  const { high, low, close } = d;
  const windows = [1, 2, 5, 14, 20];

  it('SMA, WMA y Bollinger', () => {
    for (const period of windows) {
      const expectedSma: Series = [];
      const expectedWma: Series = [];
      const middle: Series = [];
      const upper: Series = [];
      for (let i = 0; i < close.length; i++) {
        if (i < period - 1) {
          expectedSma.push(null);
          expectedWma.push(null);
          middle.push(null);
          upper.push(null);
          continue;
        }
        const window = close.slice(i - period + 1, i + 1);
        const mean = window.reduce((a, b) => a + b, 0) / period;
        const variance = window.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
        expectedSma.push(mean);
        middle.push(mean);
        upper.push(mean + 2 * Math.sqrt(variance));
        expectedWma.push(
          window.reduce((a, b, j) => a + b * (j + 1), 0) / ((period * (period + 1)) / 2),
        );
      }
      expectClose(sma(close, period), expectedSma, 9, `sma(${period})`);
      expectClose(wma(close, period), expectedWma, 9, `wma(${period})`);
      const bands = bollinger(close, period, 2);
      expectClose(bands.middle, middle, 9, `bollinger.middle(${period})`);
      expectClose(bands.upper, upper, 8, `bollinger.upper(${period})`);
    }
  });

  it('Bollinger es estable con precios de nivel muy alto y poca dispersión', () => {
    const base = 1e6;
    const values = syntheticOhlcv(300, 13).close.map((v) => base + v / 100);
    const bands = bollinger(values, 20, 2);
    for (let i = 19; i < values.length; i++) {
      const window = values.slice(i - 19, i + 1);
      const mean = window.reduce((a, b) => a + b, 0) / 20;
      const deviation = Math.sqrt(window.reduce((a, b) => a + (b - mean) ** 2, 0) / 20);
      expect(bands.upper[i]! - bands.middle[i]!, `i=${i}`).toBeCloseTo(2 * deviation, 6);
    }
  });

  it('estocástico rápido, Williams %R y ROC', () => {
    for (const period of windows) {
      const k = stochastic(high, low, close, period, 1, 1).k;
      const r = williamsR(high, low, close, period);
      for (let i = period - 1; i < close.length; i++) {
        const hh = Math.max(...high.slice(i - period + 1, i + 1));
        const ll = Math.min(...low.slice(i - period + 1, i + 1));
        expect(k[i]!, `k(${period})[${i}]`).toBeCloseTo((100 * (close[i]! - ll)) / (hh - ll), 9);
        expect(r[i]!, `%R(${period})[${i}]`).toBeCloseTo((-100 * (hh - close[i]!)) / (hh - ll), 9);
      }
      const rate = roc(close, period);
      for (let i = period; i < close.length; i++) {
        expect(rate[i]!).toBeCloseTo(
          (100 * (close[i]! - close[i - period]!)) / close[i - period]!,
          9,
        );
      }
    }
  });

  it('Ultimate Oscillator', () => {
    const result = ultimateOscillator(high, low, close, 7, 14, 28);
    const bp = (i: number) => close[i]! - Math.min(low[i]!, close[i - 1]!);
    const tr = (i: number) => Math.max(high[i]!, close[i - 1]!) - Math.min(low[i]!, close[i - 1]!);
    const average = (i: number, period: number) => {
      let sumBp = 0;
      let sumTr = 0;
      for (let j = i - period + 1; j <= i; j++) {
        sumBp += bp(j);
        sumTr += tr(j);
      }
      return sumBp / sumTr;
    };
    for (let i = 28; i < close.length; i++) {
      const expected = (100 * (4 * average(i, 7) + 2 * average(i, 14) + average(i, 28))) / 7;
      expect(result[i]!, `i=${i}`).toBeCloseTo(expected, 9);
    }
  });

  it('CCI con la fórmula explícita', () => {
    const result = cci(high, low, close, 20);
    const typical = close.map((c, i) => (high[i]! + low[i]! + c) / 3);
    for (let i = 19; i < close.length; i++) {
      const window = typical.slice(i - 19, i + 1);
      const mean = window.reduce((a, b) => a + b, 0) / 20;
      const deviation = window.reduce((a, b) => a + Math.abs(b - mean), 0) / 20;
      expect(result[i]!).toBeCloseTo((typical[i]! - mean) / (0.015 * deviation), 9);
    }
  });

  it('EMA con la recurrencia explícita', () => {
    const period = 10;
    const result = ema(close, period);
    let previous = close.slice(0, period).reduce((a, b) => a + b, 0) / period;
    expect(result[period - 1]).toBeCloseTo(previous, 12);
    for (let i = period; i < close.length; i++) {
      previous = (close[i]! * 2) / (period + 1) + (previous * (period - 1)) / (period + 1);
      expect(result[i]!).toBeCloseTo(previous, 9);
    }
  });
});

describe('invarianzas', () => {
  const d = syntheticOhlcv(300, 15);

  it('trasladar los precios traslada las medias y no cambia los osciladores', () => {
    const shift = 1000;
    const shifted = mapPrices(d, (v) => v + shift);
    const run = (name: string) => ALL_INDICATORS.find((i) => i.name === name)!.run;

    for (const name of ['sma', 'ema', 'wma']) {
      const base = run(name)(d)['value']!;
      const moved = run(name)(shifted)['value']!;
      expectClose(
        moved,
        base.map((v) => (v === null ? null : v + shift)),
        8,
        name,
      );
    }
    const sar = run('parabolicSar');
    expectClose(
      sar(shifted)['value']!,
      sar(d)['value']!.map((v) => (v === null ? null : v + shift)),
      8,
      'parabolicSar',
    );
    for (const name of [
      'rsi',
      'macd',
      'stochastic',
      'atr',
      'adx',
      'cci',
      'williamsR',
      'ultimateOscillator',
      'bullBearPower',
      'obv',
    ]) {
      const base = run(name)(d);
      const moved = run(name)(shifted);
      for (const key of Object.keys(base))
        expectClose(moved[key]!, base[key]!, 6, `${name}.${key}`);
    }
    const bands = bollinger(shifted.close);
    const reference = bollinger(d.close);
    expectClose(
      bands.upper.map((v, i) => (v === null ? null : v - bands.lower[i]!)),
      reference.upper.map((v, i) => (v === null ? null : v - reference.lower[i]!)),
      6,
      'ancho de Bollinger',
    );
  });

  it('escalar los precios escala las medias y no cambia los osciladores acotados ni el ROC', () => {
    const factor = 3;
    const scaled = mapPrices(d, (v) => v * factor);
    const run = (name: string) => ALL_INDICATORS.find((i) => i.name === name)!.run;
    for (const name of ['sma', 'ema', 'wma', 'atr']) {
      const base = run(name)(d)['value']!;
      const moved = run(name)(scaled)['value']!;
      expectClose(
        moved,
        base.map((v) => (v === null ? null : v * factor)),
        7,
        name,
      );
    }
    for (const name of [
      'rsi',
      'stochastic',
      'stochRsi',
      'adx',
      'cci',
      'williamsR',
      'ultimateOscillator',
      'roc',
    ]) {
      const base = run(name)(d);
      const moved = run(name)(scaled);
      for (const key of Object.keys(base))
        expectClose(moved[key]!, base[key]!, 6, `${name}.${key}`);
    }
  });

  it('invertir el signo de los precios espeja RSI, estocástico y Williams %R', () => {
    const { high, low, close } = d;
    const negHigh = low.map((v) => -v);
    const negLow = high.map((v) => -v);
    const negClose = close.map((v) => -v);
    const mirror = (series: Series, around: number): Series =>
      series.map((v) => (v === null ? null : around - v));

    expectClose(rsi(negClose), mirror(rsi(close), 100), 8, 'rsi');
    expectClose(
      stochastic(negHigh, negLow, negClose).k,
      mirror(stochastic(high, low, close).k, 100),
      8,
      'stoch k',
    );
    expectClose(
      williamsR(negHigh, negLow, negClose),
      mirror(williamsR(high, low, close), -100),
      8,
      'williams',
    );
  });
});

describe('SMA y SAR: más propiedades', () => {
  it('SMA(1) es la identidad', () => {
    const { close } = syntheticOhlcv(50, 2);
    expect(sma(close, 1)).toEqual(close);
  });

  it('el SAR de una vela nunca queda estrictamente dentro de su rango (L < SAR < H)', () => {
    // Sin cambio de tendencia el SAR queda fuera de la vela; al cambiar, vale el extremo anterior,
    // que también queda en o más allá de su máximo o su mínimo.
    for (const seed of SEEDS) {
      const { high, low } = syntheticOhlcv(500, seed);
      const sar = parabolicSar(high, low);
      for (let i = 1; i < high.length; i++) {
        const value = sar[i]!;
        expect(low[i]! < value && value < high[i]!, `semilla ${seed}, vela ${i}`).toBe(false);
      }
    }
  });

  it('el SAR siempre es un precio dentro del rango histórico de la serie', () => {
    const { high, low } = syntheticOhlcv(500, 3);
    const min = Math.min(...low);
    const max = Math.max(...high);
    for (const value of parabolicSar(high, low)) {
      if (value === null) continue;
      expect(value).toBeGreaterThanOrEqual(min);
      expect(value).toBeLessThanOrEqual(max);
    }
  });

  it('el SAR cambia de lado en las series con tendencias opuestas', () => {
    const up = Array.from({ length: 40 }, (_, i) => 100 + i);
    const down = Array.from({ length: 40 }, (_, i) => 140 - i);
    const close = [...up, ...down];
    const high = close.map((v) => v + 0.5);
    const low = close.map((v) => v - 0.5);
    const sar = parabolicSar(high, low);
    expect(sar[30]!).toBeLessThan(low[30]!); // tendencia alcista: SAR bajo el precio
    expect(sar[75]!).toBeGreaterThan(high[75]!); // tendencia bajista: SAR sobre el precio
  });
});

describe('generador de datos de prueba', () => {
  it('es determinista', () => {
    const a = random(99);
    const b = random(99);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
