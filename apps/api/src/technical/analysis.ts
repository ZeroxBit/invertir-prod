import type { Candle, Timeframe, TechnicalAnalysis } from '@invertir/shared';

import { evaluateMovingAverages } from './moving-averages';
import { PRICE_DECIMALS, roundTo } from './numbers';
import { evaluateOscillators } from './oscillators';
import { computePivots } from './pivots';
import { tally } from './tally';

/** Análisis técnico de un instrumento sin velas: no hay con qué calcular. */
export function emptyAnalysis(symbol: string, interval: Timeframe): TechnicalAnalysis {
  return {
    symbol,
    interval,
    available: false,
    asOf: null,
    price: null,
    candles: 0,
    summary: null,
    movingAverages: [],
    oscillators: [],
    pivots: [],
  };
}

/**
 * Análisis técnico completo de una temporalidad a partir de sus velas.
 *
 * - Las medias móviles y los osciladores se calculan con la ÚLTIMA vela (la del día en curso, si es
 *   la diaria); los pivotes, con la penúltima, la última cerrada.
 * - El resumen cuenta las señales válidas: las medias sin datos y el ATR no cuentan.
 * - `available` es `false`, con listas vacías y sin resumen, si no hay velas.
 *
 * @param candles Velas en orden cronológico ascendente.
 */
export function analyzeCandles(
  symbol: string,
  interval: Timeframe,
  candles: readonly Candle[],
): TechnicalAnalysis {
  const lastCandle = candles[candles.length - 1];
  if (lastCandle === undefined) return emptyAnalysis(symbol, interval);

  const movingAverages = evaluateMovingAverages(candles.map((candle) => candle.close));
  const oscillators = evaluateOscillators(candles);
  const averageSignals = movingAverages.flatMap((row) => [
    row.simple.signal,
    row.exponential.signal,
  ]);
  const oscillatorSignals = oscillators.map((row) => row.signal);

  return {
    symbol,
    interval,
    available: true,
    asOf: new Date(lastCandle.time * 1000).toISOString(),
    price: roundTo(lastCandle.close, PRICE_DECIMALS),
    candles: candles.length,
    summary: {
      overall: tally([...averageSignals, ...oscillatorSignals]),
      movingAverages: tally(averageSignals),
      oscillators: tally(oscillatorSignals),
    },
    movingAverages,
    oscillators,
    pivots: computePivots(candles),
  };
}
