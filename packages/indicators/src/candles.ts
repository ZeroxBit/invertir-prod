import type { OhlcvArrays, OhlcvCandle } from './types';

/**
 * Convierte una lista de velas en una serie por campo, el formato de entrada de los indicadores.
 * Conserva el orden de la lista (cronológico ascendente): el índice `i` de cada array es la vela
 * `i`, y los indicadores devuelven series con esa misma alineación.
 */
export function fromCandles(candles: readonly OhlcvCandle[]): OhlcvArrays {
  const n = candles.length;
  const result: OhlcvArrays = {
    open: new Array<number>(n),
    high: new Array<number>(n),
    low: new Array<number>(n),
    close: new Array<number>(n),
    volume: new Array<number>(n),
  };
  for (let i = 0; i < n; i++) {
    const candle = candles[i]!;
    result.open[i] = candle.open;
    result.high[i] = candle.high;
    result.low[i] = candle.low;
    result.close[i] = candle.close;
    result.volume[i] = candle.volume;
  }
  return result;
}
