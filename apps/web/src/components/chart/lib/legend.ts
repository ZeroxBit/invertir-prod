import type { Candle } from '@invertir/shared';

/** Lo que muestra la leyenda del crosshair para una vela. */
export interface LegendData {
  /** Inicio de la vela, en segundos Unix (UTC) reales (sin desplazar a la zona del navegador). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Cambio absoluto: el cierre menos el cierre de la vela anterior (o su apertura si es la primera). */
  change: number;
  /** Cambio sobre esa misma referencia, en porcentaje (`0.66` es 0.66 %), o `null` si es 0. */
  changePercent: number | null;
}

/**
 * Datos de la leyenda de la vela en `index` de `candles`. El cambio se mide contra el cierre de la
 * vela anterior (como en TradingView) y, en la primera, contra su propia apertura. Devuelve `null`
 * si no hay vela en esa posición.
 */
export function legendAt(candles: readonly Candle[], index: number): LegendData | null {
  const candle = candles[index];
  if (!candle) return null;
  const reference = candles[index - 1]?.close ?? candle.open;
  const change = candle.close - reference;
  return {
    time: candle.time,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    change,
    changePercent: reference !== 0 ? (change / reference) * 100 : null,
  };
}

/** Cambio entre dos precios, en el mismo formato que {@link LegendData} (`null` si la base es 0). */
export function percentChange(from: number, to: number): number | null {
  return from !== 0 ? ((to - from) / from) * 100 : null;
}
