import type { Candle } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { analyzeCandles, emptyAnalysis } from './analysis';

const candle = (index: number, close: number, spread = 0.5): Candle => ({
  time: 1_780_000_000 + index * 86_400,
  open: close,
  high: close + spread,
  low: close - spread,
  close,
  volume: 1000,
});

const series = (n: number, price: (index: number) => number, spread?: number): Candle[] =>
  Array.from({ length: n }, (_unused, i) => candle(i, price(i), spread));

describe('emptyAnalysis', () => {
  it('no está disponible: listas vacías y sin resumen, precio ni fecha', () => {
    expect(emptyAnalysis('NODATA', '1h')).toEqual({
      symbol: 'NODATA',
      interval: '1h',
      available: false,
      asOf: null,
      price: null,
      candles: 0,
      summary: null,
      movingAverages: [],
      oscillators: [],
      pivots: [],
    });
  });
});

describe('analyzeCandles', () => {
  const candles = series(250, (i) => 100 + 0.03 * i * i);

  it('sin velas devuelve el análisis vacío', () => {
    expect(analyzeCandles('AAPL', '1d', [])).toEqual(emptyAnalysis('AAPL', '1d'));
  });

  it('describe la última vela: símbolo, temporalidad, fecha ISO, precio y número de velas', () => {
    const analysis = analyzeCandles('AAPL', '4h', candles);
    const last = candles[candles.length - 1] as Candle;

    expect(analysis).toMatchObject({
      symbol: 'AAPL',
      interval: '4h',
      available: true,
      asOf: new Date(last.time * 1000).toISOString(),
      price: last.close,
      candles: 250,
    });
  });

  it('trae las 6 filas de medias, las 11 de osciladores y los 5 pivotes', () => {
    const analysis = analyzeCandles('AAPL', '1d', candles);

    expect(analysis.movingAverages).toHaveLength(6);
    expect(analysis.oscillators).toHaveLength(11);
    expect(analysis.pivots).toHaveLength(5);
  });

  it('el resumen es coherente con las filas: cuenta solo las señales válidas', () => {
    const analysis = analyzeCandles('AAPL', '1d', candles);
    const averageSignals = analysis.movingAverages.flatMap((row) => [
      row.simple.signal,
      row.exponential.signal,
    ]);
    const oscillatorSignals = analysis.oscillators.map((row) => row.signal);
    const count = (signals: (string | null)[], ...wanted: string[]) =>
      signals.filter((signal) => signal !== null && wanted.includes(signal)).length;

    const summary = analysis.summary;
    expect(summary?.movingAverages).toMatchObject({
      buy: count(averageSignals, 'buy', 'strong_buy'),
      sell: count(averageSignals, 'sell', 'strong_sell'),
      neutral: count(averageSignals, 'neutral'),
    });
    expect(summary?.oscillators).toMatchObject({
      buy: count(oscillatorSignals, 'buy', 'strong_buy'),
      sell: count(oscillatorSignals, 'sell', 'strong_sell'),
      neutral: count(oscillatorSignals, 'neutral'),
    });
    // En conjunto: la suma de los dos grupos.
    expect(summary?.overall.buy).toBe(
      (summary?.movingAverages.buy ?? 0) + (summary?.oscillators.buy ?? 0),
    );
    expect(summary?.overall.sell).toBe(
      (summary?.movingAverages.sell ?? 0) + (summary?.oscillators.sell ?? 0),
    );
    expect(summary?.overall.neutral).toBe(
      (summary?.movingAverages.neutral ?? 0) + (summary?.oscillators.neutral ?? 0),
    );
  });

  it('el ATR (sin señal) no cuenta: las señales de osciladores son como mucho 10', () => {
    const summary = analyzeCandles('AAPL', '1d', candles).summary;
    const oscillators = summary?.oscillators;

    expect(
      (oscillators?.buy ?? 0) + (oscillators?.sell ?? 0) + (oscillators?.neutral ?? 0),
    ).toBeLessThanOrEqual(10);
  });

  it('con 250 velas cuentan las 12 señales de medias; con 150, solo 10 (la de 200 no tiene datos)', () => {
    const full = analyzeCandles(
      'AAPL',
      '1d',
      series(250, (i) => 100 + i),
    ).summary?.movingAverages;
    const short = analyzeCandles(
      'AAPL',
      '1d',
      series(150, (i) => 100 + i),
    ).summary?.movingAverages;

    expect((full?.buy ?? 0) + (full?.sell ?? 0) + (full?.neutral ?? 0)).toBe(12);
    expect((short?.buy ?? 0) + (short?.sell ?? 0) + (short?.neutral ?? 0)).toBe(10);
  });

  it('una tendencia alcista fuerte da Compra fuerte en las medias', () => {
    const summary = analyzeCandles('AAPL', '1d', candles).summary;

    expect(summary?.movingAverages).toMatchObject({
      signal: 'strong_buy',
      score: 1,
      buy: 12,
      sell: 0,
    });
  });

  it('una tendencia bajista fuerte da Venta fuerte en las medias', () => {
    const summary = analyzeCandles(
      'AAPL',
      '1d',
      series(250, (i) => 1000 - 0.03 * i * i),
    ).summary;

    expect(summary?.movingAverages).toMatchObject({ signal: 'strong_sell', score: -1, sell: 12 });
  });

  it('una serie plana: sin ninguna compra ni venta; el resumen es Neutral con puntuación 0', () => {
    const analysis = analyzeCandles(
      'FLAT',
      '1d',
      series(250, () => 100.1, 0),
    );

    expect(analysis.summary?.overall).toMatchObject({
      signal: 'neutral',
      score: 0,
      buy: 0,
      sell: 0,
    });
    expect(analysis.summary?.movingAverages).toMatchObject({ buy: 0, sell: 0, neutral: 12 });
    expect(analysis.summary?.oscillators).toMatchObject({ buy: 0, sell: 0, neutral: 10 });
  });

  it('con una sola vela hay análisis pero sin medias con datos ni pivotes', () => {
    const analysis = analyzeCandles('AAPL', '1d', [candle(0, 100)]);

    expect(analysis.available).toBe(true);
    expect(analysis.candles).toBe(1);
    expect(analysis.pivots).toEqual([]);
    expect(analysis.summary?.overall).toEqual({
      signal: 'neutral',
      score: 0,
      buy: 0,
      sell: 0,
      neutral: 0,
    });
  });

  it('los pivotes salen de la penúltima vela y el precio, de la última', () => {
    const analysis = analyzeCandles('AAPL', '1d', [
      candle(0, 90, 1),
      { ...candle(1, 104), open: 95, high: 110, low: 90 },
      { ...candle(2, 500), high: 900, low: 400 },
    ]);

    expect(analysis.price).toBe(500);
    expect(analysis.pivots[0]?.pivot).toBeCloseTo((110 + 90 + 104) / 3, 6);
  });

  it('el resultado se puede serializar a JSON sin perder nada (nada de undefined ni NaN)', () => {
    const analysis = analyzeCandles('AAPL', '1d', candles);

    expect(JSON.parse(JSON.stringify(analysis))).toEqual(analysis);
  });
});
