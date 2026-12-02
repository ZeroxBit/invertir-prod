import { describe, expect, it } from 'vitest';

import {
  adx,
  atr,
  bollinger,
  bullBearPower,
  cci,
  ema,
  macd,
  obv,
  parabolicSar,
  roc,
  rsi,
  sma,
  stochRsi,
  stochastic,
  ultimateOscillator,
  vwap,
  williamsR,
  wma,
  type OhlcvArrays,
} from '../src';
import {
  ALL_INDICATORS,
  expectFinite,
  firstIndex,
  flatOhlcv,
  sessionKeys,
  syntheticCandles,
} from './helpers';

/** Recorta todos los campos de un OHLCV. */
function slice(d: OhlcvArrays, start: number, end?: number): OhlcvArrays {
  return {
    open: d.open.slice(start, end),
    high: d.high.slice(start, end),
    low: d.low.slice(start, end),
    close: d.close.slice(start, end),
    volume: d.volume.slice(start, end),
  };
}

function toOhlcv(n: number, seed: number): OhlcvArrays {
  const candles = syntheticCandles(n, seed);
  return {
    open: candles.map((c) => c.open),
    high: candles.map((c) => c.high),
    low: candles.map((c) => c.low),
    close: candles.map((c) => c.close),
    volume: candles.map((c) => c.volume),
  };
}

describe('array vacío', () => {
  it.each(ALL_INDICATORS)('$name devuelve series vacías', ({ run }) => {
    for (const series of Object.values(run(slice(toOhlcv(3, 1), 0, 0)))) {
      expect(series).toEqual([]);
    }
  });
});

describe('entrada más corta que el periodo', () => {
  // OBV y VWAP no tienen periodo de arranque; el SAR solo necesita dos velas.
  const withWarmUp = ALL_INDICATORS.filter(
    (i) => !['obv', 'vwap', 'parabolicSar'].includes(i.name),
  );

  it.each(withWarmUp)('$name: todo null y misma longitud', ({ run }) => {
    // 5 velas: menos que cualquier periodo por defecto
    for (const [key, series] of Object.entries(run(toOhlcv(5, 2)))) {
      expect(series, key).toEqual([null, null, null, null, null]);
    }
  });

  it('una sola vela', () => {
    const d = toOhlcv(1, 3);
    expect(parabolicSar(d.high, d.low)).toEqual([null]);
    expect(obv(d.close, d.volume)).toEqual([d.volume[0]]);
  });

  it('con exactamente el periodo de valores, las medias dan un solo valor', () => {
    const values = [1, 2, 3, 4, 5];
    for (const fn of [sma, ema, wma]) {
      const result = fn(values, 5);
      expect(result.slice(0, 4)).toEqual([null, null, null, null]);
      expect(result[4]).not.toBeNull();
    }
  });

  it('RSI, ATR, ROC y ADX necesitan una vela más que su periodo', () => {
    const d = toOhlcv(14, 4);
    expect(rsi(d.close, 14).every((v) => v === null)).toBe(true);
    expect(atr(d.high, d.low, d.close, 14).every((v) => v === null)).toBe(true);
    expect(roc(d.close, 14).every((v) => v === null)).toBe(true);
    const d15 = toOhlcv(15, 4);
    expect(firstIndex(rsi(d15.close, 14))).toBe(14);
    expect(firstIndex(atr(d15.high, d15.low, d15.close, 14))).toBe(14);
    expect(firstIndex(roc(d15.close, 14))).toBe(14);
    expect(adx(d15.high, d15.low, d15.close, 14).adx.every((v) => v === null)).toBe(true);
    expect(firstIndex(adx(d15.high, d15.low, d15.close, 14).plusDi)).toBe(14);
  });
});

describe('serie constante: sin NaN ni Infinity y con valores neutros', () => {
  // 0,1 no es exacto en coma flotante: las sumas de ventanas dejan restos de redondeo.
  for (const price of [50, 0.1, 123456.789]) {
    describe(`precio ${price}`, () => {
      const d = flatOhlcv(120, price, 1000);
      const { high, low, close, volume } = d;
      const closeTo = (series: (number | null)[], expected: number, digits = 9) => {
        expect(firstIndex(series)).toBeGreaterThanOrEqual(0);
        for (const value of series) {
          if (value !== null) expect(value).toBeCloseTo(expected, digits);
        }
      };

      it('RSI vale 50', () => {
        closeTo(rsi(close, 14), 50);
      });

      it('estocástico vale 50, StochRSI 50 y Williams %R −50', () => {
        const stoch = stochastic(high, low, close);
        closeTo(stoch.k, 50);
        closeTo(stoch.d, 50);
        const stochRsiResult = stochRsi(close);
        closeTo(stochRsiResult.k, 50);
        closeTo(stochRsiResult.d, 50);
        closeTo(williamsR(high, low, close), -50);
      });

      it('CCI, ROC, ATR, ADX y DI valen 0', () => {
        closeTo(cci(high, low, close), 0);
        closeTo(roc(close), 0);
        closeTo(atr(high, low, close), 0);
        const directional = adx(high, low, close);
        closeTo(directional.adx, 0);
        closeTo(directional.plusDi, 0);
        closeTo(directional.minusDi, 0);
      });

      it('el Ultimate Oscillator vale 50', () => {
        closeTo(ultimateOscillator(high, low, close), 50);
      });

      it('las medias son la constante y las bandas de Bollinger se colapsan', () => {
        const tolerance = 8 - Math.floor(Math.log10(price));
        closeTo(sma(close, 20), price, tolerance);
        closeTo(ema(close, 20), price, tolerance);
        closeTo(wma(close, 20), price, tolerance);
        const bands = bollinger(close);
        closeTo(bands.upper, price, tolerance);
        closeTo(bands.middle, price, tolerance);
        closeTo(bands.lower, price, tolerance);
      });

      it('MACD, OBV y VWAP son los esperados', () => {
        const result = macd(close);
        closeTo(result.macd, 0, 8);
        closeTo(result.signal, 0, 8);
        closeTo(result.histogram, 0, 8);
        closeTo(obv(close, volume), 1000);
        closeTo(
          vwap(high, low, close, volume, sessionKeys(120)),
          price,
          8 - Math.floor(Math.log10(price)),
        );
      });

      it('Bull/Bear Power vale 0', () => {
        const result = bullBearPower(high, low, close);
        closeTo(result.bull, 0, 8);
        closeTo(result.bear, 0, 8);
      });

      it('ningún indicador produce NaN ni Infinity', () => {
        for (const { name, run } of ALL_INDICATORS) {
          for (const [key, series] of Object.entries(run(d)))
            expectFinite(series, `${name}.${key}`);
        }
      });
    });
  }

  it('una ventana plana tras tramos con movimiento también es neutra', () => {
    const volatile = toOhlcv(80, 9);
    const price = volatile.close[79]!;
    const flat = flatOhlcv(60, price, 500);
    const d: OhlcvArrays = {
      open: [...volatile.open, ...flat.open],
      high: [...volatile.high, ...flat.high],
      low: [...volatile.low, ...flat.low],
      close: [...volatile.close, ...flat.close],
      volume: [...volatile.volume, ...flat.volume],
    };
    const last = d.close.length - 1;
    expect(cci(d.high, d.low, d.close)[last]).toBe(0);
    expect(williamsR(d.high, d.low, d.close)[last]).toBe(-50);
    // %K lento es una SMA de valores 50: puede quedar un resto de redondeo de la suma deslizante
    expect(stochastic(d.high, d.low, d.close).k[last]).toBeCloseTo(50, 9);
    expect(ultimateOscillator(d.high, d.low, d.close)[last]).toBe(50);
    expect(atr(d.high, d.low, d.close)[last]).toBeGreaterThanOrEqual(0);
    const bands = bollinger(d.close);
    expect(bands.upper[last]).toBe(price);
    expect(bands.lower[last]).toBe(price);
    for (const { name, run } of ALL_INDICATORS) {
      for (const [key, series] of Object.entries(run(d))) expectFinite(series, `${name}.${key}`);
    }
  });
});

describe('serie monótona', () => {
  const n = 100;
  const rising = Array.from({ length: n }, (_, i) => 10 + i);
  const falling = Array.from({ length: n }, (_, i) => 200 - i);

  it('creciente: el RSI es 100', () => {
    const result = rsi(rising, 14);
    expect(firstIndex(result)).toBe(14);
    for (const value of result.slice(14)) expect(value).toBe(100);
  });

  it('decreciente: el RSI es 0', () => {
    for (const value of rsi(falling, 14).slice(14)) expect(value).toBe(0);
  });

  it('creciente con cierre en el máximo: %K = 100, %R = 0, ADX = 100 con −DI = 0', () => {
    const stoch = stochastic(rising, rising, rising);
    for (const value of stoch.k.slice(15)) expect(value).toBeCloseTo(100, 9);
    for (const value of williamsR(rising, rising, rising).slice(13))
      expect(value).toBeCloseTo(0, 9);
    const directional = adx(rising, rising, rising);
    for (const value of directional.adx.slice(27)) expect(value).toBeCloseTo(100, 9);
    for (const value of directional.minusDi.slice(14)) expect(value).toBe(0);
    for (const value of directional.plusDi.slice(14)) expect(value).toBeCloseTo(100, 9);
  });

  it('decreciente con cierre en el mínimo: %K = 0, %R = −100', () => {
    for (const value of stochastic(falling, falling, falling).k.slice(15)) {
      expect(value).toBeCloseTo(0, 9);
    }
    for (const value of williamsR(falling, falling, falling).slice(13)) {
      expect(value).toBeCloseTo(-100, 9);
    }
  });

  it('creciente: ROC > 0, MACD > 0, OBV creciente y SAR por debajo del mínimo', () => {
    const high = rising.map((v) => v + 0.5);
    const low = rising.map((v) => v - 0.5);
    for (const value of roc(rising, 10).slice(10)) expect(value).toBeGreaterThan(0);
    for (const value of macd(rising).macd.slice(25)) expect(value).toBeGreaterThan(0);
    const volume = new Array<number>(n).fill(100);
    expect(obv(rising, volume)).toEqual(Array.from({ length: n }, (_, i) => 100 * (i + 1)));
    const sar = parabolicSar(high, low);
    for (let i = 1; i < n; i++) expect(sar[i]!).toBeLessThan(low[i]!);
  });
});

describe('tratamiento de NaN e Infinity en la entrada', () => {
  it('una posición no finita da null y corta la serie en tramos independientes', () => {
    expect(sma([1, 2, 3, Number.NaN, 5, 6, 7], 2)).toEqual([null, 1.5, 2.5, null, null, 5.5, 6.5]);
    expect(sma([1, 2, Number.POSITIVE_INFINITY, 4, 5], 2)).toEqual([null, 1.5, null, null, 4.5]);
    expect(sma([1, 2, Number.NEGATIVE_INFINITY, 4, 5], 2)).toEqual([null, 1.5, null, null, 4.5]);
  });

  it('también trata como hueco un null o undefined que llegue en tiempo de ejecución', () => {
    const dirty = [1, 2, null, 4, undefined, 6, 7] as unknown as number[];
    expect(sma(dirty, 2)).toEqual([null, 1.5, null, null, null, null, 6.5]);
  });

  it('el periodo de arranque se reinicia tras el hueco (nada se arrastra)', () => {
    const left = [10, 11, 12, 11, 13, 14];
    const right = [20, 19, 21, 22, 20, 23];
    const result = ema([...left, Number.NaN, ...right], 3);
    expect(result[6]).toBeNull();
    expect(result.slice(0, 6)).toEqual(ema(left, 3));
    expect(result.slice(7)).toEqual(ema(right, 3));
  });

  it('una entrada que es solo NaN da solo null', () => {
    const nans = [Number.NaN, Number.NaN, Number.NaN, Number.NaN];
    expect(rsi(nans, 2)).toEqual([null, null, null, null]);
    expect(macd(nans, 1, 2, 1).macd).toEqual([null, null, null, null]);
  });

  it('en indicadores de varias entradas basta un valor no finito en cualquiera de ellas', () => {
    const high = [10, 12, 14, 13, 15, 16, 17, 18];
    const low = [8, 9, 11, 10, 12, 13, 14, 15];
    const close = [9, 11, 13, 11.5, 14, 15, 16, 17];
    const gapped = [...close];
    gapped[3] = Number.NaN;
    const result = williamsR(high, low, gapped, 2);
    expect(result[3]).toBeNull();
    expect(result[4]).toBeNull(); // el tramo nuevo empieza en 4: aún no tiene 2 valores
    expect(result[5]).not.toBeNull();
    expect(result.slice(0, 3)).toEqual(
      williamsR(high.slice(0, 3), low.slice(0, 3), close.slice(0, 3), 2),
    );
  });

  it('cada indicador equivale a ejecutarlo por separado en cada tramo válido', () => {
    const d = toOhlcv(160, 11);
    const gap = 70;
    const dirty: OhlcvArrays = {
      open: [...d.open],
      high: [...d.high],
      low: [...d.low],
      close: [...d.close],
      volume: [...d.volume],
    };
    for (const column of [dirty.high, dirty.low, dirty.close, dirty.volume]) {
      column[gap] = Number.NaN;
    }
    for (const { name, run } of ALL_INDICATORS.filter((i) => i.name !== 'vwap')) {
      const whole = run(dirty);
      const left = run(slice(d, 0, gap));
      const right = run(slice(d, gap + 1));
      for (const key of Object.keys(whole)) {
        const series = whole[key]!;
        expect(series, `${name}.${key} longitud`).toHaveLength(160);
        expect(series[gap], `${name}.${key} en el hueco`).toBeNull();
        expect(series.slice(0, gap), `${name}.${key} tramo izquierdo`).toEqual(left[key]);
        expect(series.slice(gap + 1), `${name}.${key} tramo derecho`).toEqual(right[key]);
        expectFinite(series, `${name}.${key}`);
      }
    }
  });

  it('VWAP: la vela no válida da null, no se acumula y la sesión continúa', () => {
    const result = vwap(
      [10, 12, Number.NaN, 22],
      [8, 10, 18, 20],
      [9, 11, 19, 21],
      [100, 300, 50, 150],
      ['A', 'A', 'A', 'A'],
    );
    // sesión única: (9·100 + 11·300 + 21·150)/(100 + 300 + 150), saltándose la vela 2
    expect(result[2]).toBeNull();
    expect(result[1]).toBeCloseTo(10.5, 12);
    expect(result[3]).toBeCloseTo((900 + 3300 + 3150) / 550, 12);
  });

  it('VWAP: un volumen no finito tampoco produce NaN', () => {
    const result = vwap([10, 12], [8, 10], [9, 11], [Number.NaN, 300], ['A', 'A']);
    expect(result).toEqual([null, 11]);
  });
});
