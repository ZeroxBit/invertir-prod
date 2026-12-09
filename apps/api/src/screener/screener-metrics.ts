import { rsi, sma, type Series } from '@invertir/indicators';

/** Velas diarias que se leen de cada valor (las mismas que la página técnica: `TECHNICAL_MAX_CANDLES`). */
export const SCREENER_CANDLES = 300;

/** Periodo del RSI, como en la página técnica. */
export const RSI_PERIOD = 14;

/** Cierres que lleva el minigráfico. */
export const SPARKLINE_POINTS = 30;

/** Sesiones hacia atrás de cada rendimiento: 1 mes, 3 meses y 1 año. */
export const PERFORMANCE_SESSIONS = { perf1m: 21, perf3m: 63, perf1y: 252 } as const;

/** Lo que se calcula de los cierres diarios de un valor. */
export interface TechnicalMetrics {
  rsi: number | null;
  sma50: number | null;
  sma200: number | null;
  perf1m: number | null;
  perf3m: number | null;
  perf1y: number | null;
  sparkline: number[];
}

/** El último valor de una serie de indicadores, o `null` si está vacía o aún no tiene datos. */
function lastOf(series: Series): number | null {
  const value = series[series.length - 1];
  return value === undefined || value === null || !Number.isFinite(value) ? null : value;
}

/**
 * Rendimiento en PORCENTAJE entre el último cierre y el de hace `sessions` sesiones:
 * `(último / anterior − 1) × 100`. `null` si no hay tantas velas (hacen falta `sessions + 1`) o el
 * cierre de partida no es positivo.
 */
export function performance(closes: readonly number[], sessions: number): number | null {
  if (closes.length <= sessions) return null;
  const last = closes[closes.length - 1] as number;
  const base = closes[closes.length - 1 - sessions] as number;
  if (!(base > 0) || !Number.isFinite(last)) return null;
  return (last / base - 1) * 100;
}

/**
 * Distancia del precio al máximo de 52 semanas, en PORCENTAJE y siempre 0 o negativa:
 * `(precio / máximo − 1) × 100`. Si el precio supera al máximo (la cotización de hoy es un máximo
 * nuevo que las velas guardadas todavía no recogen) es 0. `null` si falta el precio o el máximo.
 */
export function distanceFromHigh(price: number | null, high: number | null): number | null {
  if (price === null || high === null || !Number.isFinite(price) || !(high > 0)) return null;
  const distance = (price / high - 1) * 100;
  return Math.min(0, distance) + 0;
}

/**
 * RSI de 14 sesiones, medias de 50 y 200, rendimientos a 1, 3 y 12 meses y minigráfico de los
 * últimos 30 cierres. Es el mismo cálculo que la página técnica (`rsi` y `sma` de
 * `@invertir/indicators` sobre los cierres diarios, con la vela de hoy provisional), y los valores
 * son `null` si no hay velas suficientes.
 *
 * @param closes Cierres diarios en orden cronológico ascendente (hasta {@link SCREENER_CANDLES}).
 */
export function technicalMetrics(closes: readonly number[]): TechnicalMetrics {
  return {
    rsi: lastOf(rsi(closes, RSI_PERIOD)),
    sma50: lastOf(sma(closes, 50)),
    sma200: lastOf(sma(closes, 200)),
    perf1m: performance(closes, PERFORMANCE_SESSIONS.perf1m),
    perf3m: performance(closes, PERFORMANCE_SESSIONS.perf3m),
    perf1y: performance(closes, PERFORMANCE_SESSIONS.perf1y),
    sparkline: closes.slice(-SPARKLINE_POINTS),
  };
}

/** `true` si el precio está por encima de la media; `null` si falta el precio o la media. */
export function isAbove(price: number | null, average: number | null): boolean | null {
  if (price === null || average === null) return null;
  return price > average;
}
