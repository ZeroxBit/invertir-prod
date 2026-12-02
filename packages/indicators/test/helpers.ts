import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from 'vitest';

import {
  adx,
  atr,
  bollinger,
  bullBearPower,
  cci,
  ema,
  fromCandles,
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
  type OhlcvCandle,
  type Series,
} from '../src';

/** Ruta de una fixture de Twelve Data. */
function fixturePath(name: string): string {
  return join(__dirname, 'fixtures', 'twelvedata', `${name}.json`);
}

interface RawFixture {
  values: Record<string, string>[];
}

/**
 * Lee una columna de una fixture de Twelve Data como números, en orden CRONOLÓGICO (la
 * respuesta viene en orden descendente).
 */
export function fixtureColumn(name: string, key: string): number[] {
  const raw = JSON.parse(readFileSync(fixturePath(name), 'utf8')) as RawFixture;
  return raw.values
    .map((row) => {
      const value = row[key];
      if (value === undefined) throw new Error(`La fixture ${name} no tiene la clave ${key}`);
      return Number(value);
    })
    .reverse();
}

/** Las fechas de la fixture, en orden cronológico. */
export function fixtureDates(name: string): string[] {
  const raw = JSON.parse(readFileSync(fixturePath(name), 'utf8')) as RawFixture;
  return raw.values.map((row) => row['datetime'] ?? '').reverse();
}

/** El OHLCV de AAPL diario (500 sesiones) como arrays. */
export function aaplOhlcv(): OhlcvArrays {
  const column = (key: string) => fixtureColumn('time_series', key);
  return {
    open: column('open'),
    high: column('high'),
    low: column('low'),
    close: column('close'),
    volume: column('volume'),
  };
}

export interface Comparison {
  /** Mayor diferencia absoluta en el tramo comparado. */
  maxError: number;
  /** Posiciones comparadas. */
  compared: number;
}

/**
 * Compara una serie propia con la de referencia desde la posición `from`. Falla si falta algún
 * valor propio en el tramo; la comparación de tolerancia la hace el llamador con `maxError`.
 */
export function compareSeries(
  ours: Series,
  reference: readonly number[],
  from: number,
): Comparison {
  expect(ours).toHaveLength(reference.length);
  let maxError = 0;
  let compared = 0;
  for (let i = from; i < reference.length; i++) {
    const value = ours[i];
    if (value == null) throw new Error(`Falta el valor en la posición ${i} (desde ${from})`);
    const error = Math.abs(value - reference[i]!);
    if (!(error <= maxError)) maxError = error; // también atrapa NaN
    compared++;
  }
  return { maxError, compared };
}

/** Generador pseudoaleatorio determinista (mulberry32). */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Velas sintéticas (paseo aleatorio) con low <= open, close <= high y precios positivos. */
export function syntheticCandles(n: number, seed = 1, start = 100): OhlcvCandle[] {
  const next = random(seed);
  const candles: OhlcvCandle[] = [];
  let price = start;
  for (let i = 0; i < n; i++) {
    const open = price;
    const close = Math.max(5, open + (next() - 0.5) * 4);
    const high = Math.max(open, close) + next() * 2;
    const low = Math.max(1, Math.min(open, close) - next() * 2);
    candles.push({ open, high, low, close, volume: Math.floor(1000 + next() * 9000) });
    price = close;
  }
  return candles;
}

export function syntheticOhlcv(n: number, seed = 1, start = 100): OhlcvArrays {
  return fromCandles(syntheticCandles(n, seed, start));
}

/** Claves de sesión sintéticas: una sesión nueva cada `barsPerSession` velas. */
export function sessionKeys(n: number, barsPerSession = 78): string[] {
  return Array.from(
    { length: n },
    (_, i) => `2026-01-${String(1 + Math.floor(i / barsPerSession))}`,
  );
}

/** Series con el mismo OHLCV pero con todos los precios iguales (serie plana). */
export function flatOhlcv(n: number, price = 50, volume = 1000): OhlcvArrays {
  const fill = (value: number) => new Array<number>(n).fill(value);
  return {
    open: fill(price),
    high: fill(price),
    low: fill(price),
    close: fill(price),
    volume: fill(volume),
  };
}

/** Un indicador ejecutable sobre OHLCV, con una o varias salidas (`value` si es una sola). */
export interface IndicatorCase {
  name: string;
  run: (d: OhlcvArrays) => Record<string, Series>;
}

/** Todos los indicadores de series con sus parámetros por defecto (VWAP aparte: usa sesiones). */
export const ALL_INDICATORS: IndicatorCase[] = [
  { name: 'sma', run: (d) => ({ value: sma(d.close, 20) }) },
  { name: 'ema', run: (d) => ({ value: ema(d.close, 20) }) },
  { name: 'wma', run: (d) => ({ value: wma(d.close, 20) }) },
  { name: 'bollinger', run: (d) => ({ ...bollinger(d.close) }) },
  { name: 'parabolicSar', run: (d) => ({ value: parabolicSar(d.high, d.low) }) },
  { name: 'rsi', run: (d) => ({ value: rsi(d.close) }) },
  { name: 'macd', run: (d) => ({ ...macd(d.close) }) },
  { name: 'stochastic', run: (d) => ({ ...stochastic(d.high, d.low, d.close) }) },
  { name: 'stochRsi', run: (d) => ({ ...stochRsi(d.close) }) },
  { name: 'atr', run: (d) => ({ value: atr(d.high, d.low, d.close) }) },
  { name: 'adx', run: (d) => ({ ...adx(d.high, d.low, d.close) }) },
  { name: 'cci', run: (d) => ({ value: cci(d.high, d.low, d.close) }) },
  { name: 'williamsR', run: (d) => ({ value: williamsR(d.high, d.low, d.close) }) },
  { name: 'roc', run: (d) => ({ value: roc(d.close) }) },
  { name: 'obv', run: (d) => ({ value: obv(d.close, d.volume) }) },
  {
    name: 'ultimateOscillator',
    run: (d) => ({ value: ultimateOscillator(d.high, d.low, d.close) }),
  },
  { name: 'bullBearPower', run: (d) => ({ ...bullBearPower(d.high, d.low, d.close) }) },
  {
    name: 'vwap',
    run: (d) => ({ value: vwap(d.high, d.low, d.close, d.volume, sessionKeys(d.close.length)) }),
  },
];

/** Comprueba una serie con `null` en las mismas posiciones y valores iguales con `digits` decimales. */
export function expectSeries(
  actual: Series,
  expected: readonly (number | null)[],
  digits = 9,
): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => {
    const got = actual[i];
    if (value === null) {
      expect(got, `posición ${i}`).toBeNull();
    } else {
      expect(got, `posición ${i}`).not.toBeNull();
      expect(got as number, `posición ${i}`).toBeCloseTo(value, digits);
    }
  });
}

/** Verifica que ningún valor de la serie es `NaN` ni infinito. */
export function expectFinite(series: Series, label = 'serie'): void {
  series.forEach((value, i) => {
    if (value !== null) expect(Number.isFinite(value), `${label}[${i}] = ${value}`).toBe(true);
  });
}

/** Índice del primer valor no nulo (-1 si no hay ninguno). */
export function firstIndex(series: Series): number {
  return series.findIndex((value) => value !== null);
}
