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
} from '../src';
import { ALL_INDICATORS, expectFinite, syntheticOhlcv } from './helpers';

const d = syntheticOhlcv(120, 5);
const { high, low, close, volume } = d;

interface PeriodCase {
  /** Indicador y parámetro que se invalida. */
  name: string;
  param: string;
  call: (period: number) => unknown;
}

/** Cada parámetro de periodo de cada indicador, para invalidarlo uno a uno. */
const PERIOD_CASES: PeriodCase[] = [
  { name: 'sma', param: 'period', call: (p) => sma(close, p) },
  { name: 'ema', param: 'period', call: (p) => ema(close, p) },
  { name: 'wma', param: 'period', call: (p) => wma(close, p) },
  { name: 'bollinger', param: 'period', call: (p) => bollinger(close, p) },
  { name: 'rsi', param: 'period', call: (p) => rsi(close, p) },
  { name: 'macd', param: 'fast', call: (p) => macd(close, p, 26, 9) },
  { name: 'macd', param: 'slow', call: (p) => macd(close, 12, p, 9) },
  { name: 'macd', param: 'signal', call: (p) => macd(close, 12, 26, p) },
  { name: 'stochastic', param: 'kPeriod', call: (p) => stochastic(high, low, close, p, 3, 3) },
  { name: 'stochastic', param: 'kSmooth', call: (p) => stochastic(high, low, close, 14, p, 3) },
  { name: 'stochastic', param: 'dSmooth', call: (p) => stochastic(high, low, close, 14, 3, p) },
  { name: 'stochRsi', param: 'rsiPeriod', call: (p) => stochRsi(close, p, 14, 3, 3) },
  { name: 'stochRsi', param: 'stochPeriod', call: (p) => stochRsi(close, 14, p, 3, 3) },
  { name: 'stochRsi', param: 'kSmooth', call: (p) => stochRsi(close, 14, 14, p, 3) },
  { name: 'stochRsi', param: 'dSmooth', call: (p) => stochRsi(close, 14, 14, 3, p) },
  { name: 'atr', param: 'period', call: (p) => atr(high, low, close, p) },
  { name: 'adx', param: 'period', call: (p) => adx(high, low, close, p) },
  { name: 'cci', param: 'period', call: (p) => cci(high, low, close, p) },
  { name: 'williamsR', param: 'period', call: (p) => williamsR(high, low, close, p) },
  { name: 'roc', param: 'period', call: (p) => roc(close, p) },
  {
    name: 'ultimateOscillator',
    param: 'period1',
    call: (p) => ultimateOscillator(high, low, close, p, 14, 28),
  },
  {
    name: 'ultimateOscillator',
    param: 'period2',
    call: (p) => ultimateOscillator(high, low, close, 7, p, 28),
  },
  {
    name: 'ultimateOscillator',
    param: 'period3',
    call: (p) => ultimateOscillator(high, low, close, 7, 14, p),
  },
  { name: 'bullBearPower', param: 'period', call: (p) => bullBearPower(high, low, close, p) },
];

describe('periodos no válidos', () => {
  const invalid = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY];

  for (const { name, param, call } of PERIOD_CASES) {
    it(`${name}(${param}) lanza un RangeError claro con ${invalid.map(String).join(', ')}`, () => {
      for (const period of invalid) {
        expect(() => call(period), String(period)).toThrow(RangeError);
        expect(() => call(period), String(period)).toThrow(
          new RegExp(`^${param} debe ser un entero >= 1`),
        );
      }
    });
  }

  it('el periodo se valida aunque la entrada esté vacía', () => {
    expect(() => sma([], 0)).toThrow(RangeError);
    expect(() => rsi([], -3)).toThrow(RangeError);
  });

  it('el periodo 1 es válido y nunca produce NaN ni Infinity', () => {
    const results = [
      sma(close, 1),
      ema(close, 1),
      wma(close, 1),
      ...Object.values(bollinger(close, 1)),
      rsi(close, 1),
      ...Object.values(macd(close, 1, 1, 1)),
      ...Object.values(stochastic(high, low, close, 1, 1, 1)),
      ...Object.values(stochRsi(close, 1, 1, 1, 1)),
      atr(high, low, close, 1),
      ...Object.values(adx(high, low, close, 1)),
      cci(high, low, close, 1),
      williamsR(high, low, close, 1),
      roc(close, 1),
      ultimateOscillator(high, low, close, 1, 1, 1),
      ...Object.values(bullBearPower(high, low, close, 1)),
    ];
    for (const series of results) expectFinite(series);
    expect(sma(close, 1)).toEqual(close);
    expect(bollinger(close, 1).upper).toEqual(close);
  });

  it('un periodo mayor que la serie es válido y da solo null', () => {
    expect(sma(close, 10_000).every((v) => v === null)).toBe(true);
  });
});

describe('arrays de distinta longitud', () => {
  const shortArray = close.slice(0, 100);

  const cases: [string, () => unknown][] = [
    ['stochastic', () => stochastic(high, shortArray, close)],
    ['williamsR', () => williamsR(high, low, shortArray)],
    ['atr', () => atr(shortArray, low, close)],
    ['adx', () => adx(high, shortArray, close)],
    ['cci', () => cci(high, low, shortArray)],
    ['ultimateOscillator', () => ultimateOscillator(high, low, shortArray)],
    ['bullBearPower', () => bullBearPower(high, shortArray, close)],
    ['obv', () => obv(close, volume.slice(0, 5))],
    ['parabolicSar', () => parabolicSar(high, shortArray)],
    ['vwap (volumen)', () => vwap(high, low, close, shortArray, new Array<string>(120).fill('A'))],
    ['vwap (sesiones)', () => vwap(high, low, close, volume, ['A'])],
  ];

  it.each(cases)('%s lanza un RangeError que nombra la función', (name, call) => {
    expect(call).toThrow(RangeError);
    expect(call).toThrow(
      new RegExp(`^${name.split(' ')[0]}: los arrays deben tener la misma longitud`),
    );
  });

  it('la longitud se comprueba antes que cualquier otro cálculo (también si están vacíos)', () => {
    expect(() => atr([], [1], [])).toThrow(RangeError);
  });
});

describe('otros parámetros', () => {
  it('bollinger rechaza un multiplicador negativo o no finito', () => {
    for (const mult of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => bollinger(close, 20, mult)).toThrow(RangeError);
      expect(() => bollinger(close, 20, mult)).toThrow(/mult/);
    }
    expect(() => bollinger(close, 20, 0)).not.toThrow();
  });

  it('parabolicSar rechaza un paso no positivo o un máximo menor que el paso', () => {
    for (const step of [0, -0.02, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => parabolicSar(high, low, step, 0.2)).toThrow(RangeError);
      expect(() => parabolicSar(high, low, step, 0.2)).toThrow(/step/);
    }
    expect(() => parabolicSar(high, low, 0.1, 0.05)).toThrow(/max/);
    expect(() => parabolicSar(high, low, 0.1, Number.NaN)).toThrow(/max/);
    expect(() => parabolicSar(high, low, 0.1, 0.1)).not.toThrow();
  });
});

describe('parámetros por defecto', () => {
  it('coinciden con los documentados', () => {
    expect(rsi(close)).toEqual(rsi(close, 14));
    expect(bollinger(close)).toEqual(bollinger(close, 20, 2));
    expect(macd(close)).toEqual(macd(close, 12, 26, 9));
    expect(stochastic(high, low, close)).toEqual(stochastic(high, low, close, 14, 3, 3));
    expect(stochRsi(close)).toEqual(stochRsi(close, 14, 14, 3, 3));
    expect(atr(high, low, close)).toEqual(atr(high, low, close, 14));
    expect(adx(high, low, close)).toEqual(adx(high, low, close, 14));
    expect(cci(high, low, close)).toEqual(cci(high, low, close, 14));
    expect(williamsR(high, low, close)).toEqual(williamsR(high, low, close, 14));
    expect(roc(close)).toEqual(roc(close, 10));
    expect(ultimateOscillator(high, low, close)).toEqual(
      ultimateOscillator(high, low, close, 7, 14, 28),
    );
    expect(bullBearPower(high, low, close)).toEqual(bullBearPower(high, low, close, 13));
    expect(parabolicSar(high, low)).toEqual(parabolicSar(high, low, 0.02, 0.2));
  });
});

describe('inmutabilidad de la entrada', () => {
  it('ningún indicador modifica los arrays (funcionan con arrays congelados)', () => {
    const copy = syntheticOhlcv(120, 5);
    const frozen = syntheticOhlcv(120, 5);
    for (const column of Object.values(frozen)) Object.freeze(column);
    for (const { name, run } of ALL_INDICATORS) {
      expect(run(frozen), name).toEqual(run(copy));
    }
  });
});
