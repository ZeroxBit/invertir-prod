import type { Candle } from '@invertir/shared';

/**
 * Vela Heikin-Ashi a partir de la anterior (ya convertida) y de la vela real:
 *
 * - cierre = (apertura + máximo + mínimo + cierre) / 4;
 * - apertura = (apertura HA anterior + cierre HA anterior) / 2; la primera vela usa
 *   (apertura + cierre) / 2 de la real;
 * - máximo = el mayor de {máximo real, apertura HA, cierre HA}; el mínimo, igual con el menor.
 *
 * Como cada vela depende de la anterior, para actualizar solo la última basta con la HA de la
 * penúltima (no hace falta recalcular toda la serie).
 */
export function heikinAshiNext(previous: Candle | undefined, candle: Candle): Candle {
  const close = (candle.open + candle.high + candle.low + candle.close) / 4;
  const open = previous ? (previous.open + previous.close) / 2 : (candle.open + candle.close) / 2;
  return {
    time: candle.time,
    open,
    high: Math.max(candle.high, open, close),
    low: Math.min(candle.low, open, close),
    close,
    volume: candle.volume,
  };
}

/** Convierte una serie de velas a Heikin-Ashi (mismo orden, mismo `time` y mismo volumen). */
export function heikinAshi(candles: readonly Candle[]): Candle[] {
  const result: Candle[] = [];
  for (const candle of candles) {
    result.push(heikinAshiNext(result[result.length - 1], candle));
  }
  return result;
}
