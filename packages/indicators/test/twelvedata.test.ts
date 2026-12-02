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
  stochRsi,
  stochastic,
  ultimateOscillator,
  williamsR,
  wma,
  type Series,
} from '../src';
import { aaplOhlcv, compareSeries, fixtureColumn, fixtureDates } from './helpers';

/**
 * Compara cada indicador con las respuestas REALES de Twelve Data para AAPL diario (500 sesiones,
 * 2024-11-29 a 2026-11-27).
 *
 * Twelve Data calcula sobre un histórico más largo que esas 500 sesiones, así que en los
 * indicadores recursivos (EMA, Wilder, MACD, ADX, StochRSI) los primeros valores no coinciden:
 * se comparan las ÚLTIMAS 250 sesiones. Los indicadores de ventana (SMA, WMA, Bollinger,
 * Estocástico, CCI, %R, ROC, Ultimate Oscillator) no dependen del arranque y se comparan desde su
 * primer valor.
 *
 * Las tolerancias (absolutas) son de 5 a 20 veces el error máximo observado. Ese error, de
 * ~1e-5, es el redondeo de las entradas y salidas de Twelve Data (cadenas con artefactos de
 * coma flotante simple, como "358.54001"); una convención distinta (desviación muestral,
 * otra inicialización) produce diferencias de 1e-2 o mayores y haría fallar estos tests.
 */
const LAST = 250;
const data = aaplOhlcv();
const { high, low, close, volume } = data;
const n = close.length;

interface Case {
  /** Indicador y salida comparada. */
  name: string;
  ours: () => Series;
  fixture: string;
  key: string;
  /** Tolerancia absoluta. */
  tolerance: number;
  /** Desde dónde se compara: `last` (últimas 250 sesiones) o `first` (desde el primer valor). */
  from: 'last' | 'first';
}

const bands = () => bollinger(close, 20, 2);
const macdResult = () => macd(close, 12, 26, 9);
const stoch = () => stochastic(high, low, close, 14, 3, 3);
const stochRsiResult = () => stochRsi(close, 14, 14, 3, 3);
const adxResult = () => adx(high, low, close, 14);

const cases: Case[] = [
  {
    name: 'SMA(20)',
    ours: () => sma(close, 20),
    fixture: 'sma_20',
    key: 'sma',
    tolerance: 5e-5,
    from: 'first',
  },
  {
    name: 'EMA(20)',
    ours: () => ema(close, 20),
    fixture: 'ema_20',
    key: 'ema',
    tolerance: 5e-5,
    from: 'last',
  },
  {
    name: 'WMA(20)',
    ours: () => wma(close, 20),
    fixture: 'wma_20',
    key: 'wma',
    tolerance: 5e-5,
    from: 'first',
  },
  {
    name: 'RSI(14)',
    ours: () => rsi(close, 14),
    fixture: 'rsi_14',
    key: 'rsi',
    tolerance: 5e-4,
    from: 'last',
  },
  {
    name: 'MACD línea',
    ours: () => macdResult().macd,
    fixture: 'macd_12_26_9',
    key: 'macd',
    tolerance: 5e-5,
    from: 'last',
  },
  {
    name: 'MACD señal',
    ours: () => macdResult().signal,
    fixture: 'macd_12_26_9',
    key: 'macd_signal',
    tolerance: 5e-5,
    from: 'last',
  },
  {
    name: 'MACD histograma',
    ours: () => macdResult().histogram,
    fixture: 'macd_12_26_9',
    key: 'macd_hist',
    tolerance: 5e-5,
    from: 'last',
  },
  {
    name: 'Bollinger superior',
    ours: () => bands().upper,
    fixture: 'bbands_20_2',
    key: 'upper_band',
    tolerance: 1e-4,
    from: 'first',
  },
  {
    name: 'Bollinger media',
    ours: () => bands().middle,
    fixture: 'bbands_20_2',
    key: 'middle_band',
    tolerance: 5e-5,
    from: 'first',
  },
  {
    name: 'Bollinger inferior',
    ours: () => bands().lower,
    fixture: 'bbands_20_2',
    key: 'lower_band',
    tolerance: 1e-4,
    from: 'first',
  },
  {
    name: 'Estocástico %K',
    ours: () => stoch().k,
    fixture: 'stoch_14_3_3',
    key: 'slow_k',
    tolerance: 5e-4,
    from: 'first',
  },
  {
    name: 'Estocástico %D',
    ours: () => stoch().d,
    fixture: 'stoch_14_3_3',
    key: 'slow_d',
    tolerance: 5e-4,
    from: 'first',
  },
  {
    name: 'StochRSI K',
    ours: () => stochRsiResult().k,
    fixture: 'stochrsi_14_14_3_3',
    key: 'k',
    tolerance: 2e-3,
    from: 'last',
  },
  {
    name: 'StochRSI D',
    ours: () => stochRsiResult().d,
    fixture: 'stochrsi_14_14_3_3',
    key: 'd',
    tolerance: 2e-3,
    from: 'last',
  },
  {
    name: 'ATR(14)',
    ours: () => atr(high, low, close, 14),
    fixture: 'atr_14',
    key: 'atr',
    tolerance: 5e-5,
    from: 'last',
  },
  {
    name: 'ADX(14)',
    ours: () => adxResult().adx,
    fixture: 'adx_14',
    key: 'adx',
    tolerance: 5e-4,
    from: 'last',
  },
  {
    name: '+DI(14)',
    ours: () => adxResult().plusDi,
    fixture: 'plus_di_14',
    key: 'plus_di',
    tolerance: 5e-4,
    from: 'last',
  },
  {
    name: '-DI(14)',
    ours: () => adxResult().minusDi,
    fixture: 'minus_di_14',
    key: 'minus_di',
    tolerance: 5e-4,
    from: 'last',
  },
  {
    name: 'CCI(14)',
    ours: () => cci(high, low, close, 14),
    fixture: 'cci_14',
    key: 'cci',
    tolerance: 2e-3,
    from: 'first',
  },
  {
    name: 'Williams %R(14)',
    ours: () => williamsR(high, low, close, 14),
    fixture: 'willr_14',
    key: 'willr',
    tolerance: 5e-4,
    from: 'first',
  },
  {
    name: 'ROC(10)',
    ours: () => roc(close, 10),
    fixture: 'roc_10',
    key: 'roc',
    tolerance: 1e-4,
    from: 'first',
  },
  {
    name: 'Ultimate Oscillator(7,14,28)',
    ours: () => ultimateOscillator(high, low, close, 7, 14, 28),
    fixture: 'ultosc_7_14_28',
    key: 'ultosc',
    tolerance: 5e-4,
    from: 'first',
  },
  {
    name: 'SAR(0,02; 0,2)',
    ours: () => parabolicSar(high, low, 0.02, 0.2),
    fixture: 'sar_002_02',
    key: 'sar',
    tolerance: 1e-4,
    from: 'last',
  },
];

describe('fixtures de Twelve Data (AAPL diario)', () => {
  it('la entrada tiene 500 sesiones en orden cronológico', () => {
    const dates = fixtureDates('time_series');
    expect(dates).toHaveLength(500);
    expect(dates[0]).toBe('2024-11-29');
    expect(dates[499]).toBe('2026-11-27');
    expect([...dates].sort()).toEqual(dates);
    expect(volume).toHaveLength(500);
  });

  it('todas las fixtures de indicadores comparten las mismas fechas', () => {
    const dates = fixtureDates('time_series');
    for (const fixture of new Set(cases.map((c) => c.fixture).concat('obv'))) {
      expect(fixtureDates(fixture), fixture).toEqual(dates);
    }
  });

  it.each(cases)('$name coincide con Twelve Data (tol. $tolerance)', (testCase) => {
    const ours = testCase.ours();
    const reference = fixtureColumn(testCase.fixture, testCase.key);
    const first = ours.findIndex((value) => value !== null);
    const from = testCase.from === 'last' ? n - LAST : first;
    expect(first).toBeLessThanOrEqual(n - LAST);
    const { maxError, compared } = compareSeries(ours, reference, from);
    expect(compared).toBeGreaterThanOrEqual(LAST);
    expect(maxError).toBeLessThan(testCase.tolerance);
  });

  it('OBV: las diferencias diarias coinciden exactamente (el nivel depende del origen)', () => {
    const ours = obv(close, volume);
    const reference = fixtureColumn('obv', 'obv');
    for (let i = 1; i < n; i++) {
      expect(ours[i]! - ours[i - 1]!).toBe(reference[i]! - reference[i - 1]!);
    }
    // Twelve Data acumula desde un origen anterior: la diferencia de nivel es constante.
    const offset = reference[0]! - ours[0]!;
    expect(Number.isInteger(offset)).toBe(true);
    for (let i = 0; i < n; i++) expect(reference[i]! - ours[i]!).toBe(offset);
  });

  it('el primer valor de cada indicador cae donde indica la documentación', () => {
    const firstIndex = (series: Series) => series.findIndex((v) => v !== null);
    expect(firstIndex(sma(close, 20))).toBe(19);
    expect(firstIndex(ema(close, 20))).toBe(19);
    expect(firstIndex(wma(close, 20))).toBe(19);
    expect(firstIndex(rsi(close, 14))).toBe(14);
    expect(firstIndex(macdResult().macd)).toBe(25);
    expect(firstIndex(macdResult().signal)).toBe(33);
    expect(firstIndex(stoch().k)).toBe(15);
    expect(firstIndex(stoch().d)).toBe(17);
    expect(firstIndex(stochRsiResult().k)).toBe(29);
    expect(firstIndex(stochRsiResult().d)).toBe(31);
    expect(firstIndex(atr(high, low, close, 14))).toBe(14);
    expect(firstIndex(adxResult().plusDi)).toBe(14);
    expect(firstIndex(adxResult().adx)).toBe(27);
    expect(firstIndex(cci(high, low, close, 14))).toBe(13);
    expect(firstIndex(williamsR(high, low, close, 14))).toBe(13);
    expect(firstIndex(roc(close, 10))).toBe(10);
    expect(firstIndex(ultimateOscillator(high, low, close))).toBe(28);
    expect(firstIndex(parabolicSar(high, low))).toBe(1);
  });
});
