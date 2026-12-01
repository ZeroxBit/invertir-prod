import { isIntraday, type Candle, type Quote, type Timeframe } from '@invertir/shared';
import { INTERVAL_SECONDS } from './options';

const DAY_SECONDS = 86_400;

/**
 * Fin (exclusivo) del intervalo de una vela, en segundos Unix. Para intradía y 1D, 1S es el inicio
 * más la duración; para 1M es el primer día del mes siguiente (UTC).
 */
export function candleEnd(time: number, interval: Timeframe): number {
  if (interval === '1M') {
    const start = new Date(time * 1000);
    return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) / 1000;
  }
  return (
    time +
    (isIntraday(interval) ? INTERVAL_SECONDS[interval] : DAY_SECONDS * (interval === '1w' ? 7 : 1))
  );
}

/**
 * Funde una cotización en vivo con la última vela: el cierre pasa a ser el precio y el máximo y el
 * mínimo se amplían si los supera. Devuelve `null` si no hay nada que cambiar:
 *
 * - la cotización es anterior al inicio de la vela, o posterior a su fin (es de la vela siguiente,
 *   que llegará con la próxima petición de velas: la web no replica la alineación de sesión);
 * - el precio o la fecha no son válidos;
 * - el precio es el mismo que el cierre y no cambia el máximo ni el mínimo.
 */
export function mergeQuote(
  candle: Candle,
  quote: Pick<Quote, 'price' | 'updatedAt'>,
  interval: Timeframe,
): Candle | null {
  const { price } = quote;
  const at = Date.parse(quote.updatedAt) / 1000;
  if (!Number.isFinite(price) || !Number.isFinite(at)) return null;
  if (at < candle.time || at >= candleEnd(candle.time, interval)) return null;

  const high = Math.max(candle.high, price);
  const low = Math.min(candle.low, price);
  if (price === candle.close && high === candle.high && low === candle.low) return null;
  return { ...candle, close: price, high, low };
}

const sameCandle = (a: Candle, b: Candle): boolean =>
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.close === b.close &&
  a.volume === b.volume;

/** Resultado de {@link mergeCandles}. */
export interface MergedCandles {
  /** Todas las velas, en orden ascendente. */
  candles: Candle[];
  /** Las velas nuevas o modificadas, en orden ascendente (las que hay que enviar al gráfico). */
  changed: Candle[];
}

/**
 * Funde unas velas recientes (la petición de cada 60 s) con las que ya hay: las de un `time` que ya
 * existe sustituyen a la anterior, las posteriores a la última se añaden y las anteriores a la
 * primera se descartan. Una vela recibida con un `time` intermedio que no existe se ignora (no hay
 * dónde colocarla sin recargar todo). No modifica los argumentos.
 */
export function mergeCandles(
  existing: readonly Candle[],
  incoming: readonly Candle[],
): MergedCandles {
  const candles = [...existing];
  const changed: Candle[] = [];
  const indexByTime = new Map<number, number>();
  candles.forEach((candle, index) => indexByTime.set(candle.time, index));

  const first = candles[0];
  const sorted = [...incoming].sort((a, b) => a.time - b.time);
  for (const candle of sorted) {
    const index = indexByTime.get(candle.time);
    if (index !== undefined) {
      const current = candles[index];
      if (current && !sameCandle(current, candle)) {
        candles[index] = candle;
        changed.push(candle);
      }
      continue;
    }
    const last = candles[candles.length - 1];
    if (first && last && (candle.time < first.time || candle.time < last.time)) continue;
    indexByTime.set(candle.time, candles.length);
    candles.push(candle);
    changed.push(candle);
  }
  return { candles, changed };
}
