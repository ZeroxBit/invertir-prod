import type { Candle } from '@invertir/shared';

/** Una fila de la tabla de históricos. */
export interface HistoryRow {
  /** Inicio de la vela, en segundos Unix (00:00 UTC de la fecha de sesión). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Cambio del cierre contra el de la vela anterior, en porcentaje; `null` en la primera vela. */
  changePercent: number | null;
}

/**
 * Convierte las velas (de la más antigua a la más reciente) en filas con el cambio % contra el
 * cierre anterior. La primera vela del periodo no tiene anterior, así que su cambio es `null`.
 */
export function buildHistoryRows(candles: readonly Candle[]): HistoryRow[] {
  return candles.map((candle, index) => {
    const previous = candles[index - 1]?.close;
    const changePercent =
      previous !== undefined && previous !== 0
        ? ((candle.close - previous) / previous) * 100
        : null;
    return { ...candle, changePercent };
  });
}

/** Un extremo del periodo: su valor y la vela donde ocurrió. */
export interface Extreme {
  value: number;
  /** Inicio de la vela, en segundos Unix. */
  time: number;
}

/** Resumen de un periodo de velas. */
export interface PeriodSummary {
  /** Número de velas. */
  count: number;
  /** Cambio desde la apertura de la primera vela hasta el último cierre, en porcentaje. */
  changePercent: number | null;
  /** Máximo del periodo. */
  high: Extreme;
  /** Mínimo del periodo. */
  low: Extreme;
  /** Volumen medio por vela, o `null` si no hay volumen (divisas, cripto). */
  averageVolume: number | null;
}

/** Resumen de las velas de un periodo, o `null` si no hay ninguna. */
export function summarizePeriod(candles: readonly Candle[]): PeriodSummary | null {
  const firstCandle = candles[0];
  const lastCandle = candles[candles.length - 1];
  if (!firstCandle || !lastCandle) return null;

  let high: Extreme = { value: firstCandle.high, time: firstCandle.time };
  let low: Extreme = { value: firstCandle.low, time: firstCandle.time };
  let volume = 0;
  for (const candle of candles) {
    if (candle.high > high.value) high = { value: candle.high, time: candle.time };
    if (candle.low < low.value) low = { value: candle.low, time: candle.time };
    volume += Number.isFinite(candle.volume) ? candle.volume : 0;
  }

  return {
    count: candles.length,
    changePercent:
      firstCandle.open !== 0
        ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100
        : null,
    high,
    low,
    averageVolume: volume > 0 ? volume / candles.length : null,
  };
}

/** Una página de una lista. */
export interface Page<T> {
  items: T[];
  /** Página actual (se ajusta al rango válido). */
  page: number;
  totalPages: number;
  total: number;
  /** Posición (desde 1) del primer y del último elemento de la página; 0 si no hay ninguno. */
  firstIndex: number;
  lastIndex: number;
}

/** Corta una lista en páginas. Una página fuera de rango se ajusta a la primera o a la última. */
export function paginate<T>(items: readonly T[], page: number, pageSize: number): Page<T> {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), totalPages);
  const start = (current - 1) * pageSize;
  const slice = items.slice(start, start + pageSize);
  return {
    items: slice,
    page: current,
    totalPages,
    total,
    firstIndex: slice.length > 0 ? start + 1 : 0,
    lastIndex: start + slice.length,
  };
}
