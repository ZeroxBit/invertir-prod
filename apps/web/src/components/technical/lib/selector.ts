import {
  TECHNICAL_TIMEFRAMES,
  isIntraday,
  type SignalTally,
  type TechnicalSummaryResponse,
  type TechnicalTimeframe,
} from '@invertir/shared';
import { TIMEFRAME_LABELS } from './timeframes';

/** Una temporalidad del selector, lista para pintar. */
export interface SelectorItem {
  interval: TechnicalTimeframe;
  label: string;
  /** `false` si no se puede elegir (no hay velas o el instrumento no tiene esa temporalidad). */
  available: boolean;
  /** Por qué no está disponible (solo si `available` es `false`). */
  reason?: string;
  /** Señal global de la temporalidad, o `null` si no hay resumen o no está disponible. */
  overall: SignalTally | null;
}

export const DAILY_ONLY_REASON = 'Este instrumento solo tiene velas diarias, sin datos intradía';
export const NO_CANDLES_REASON = 'Todavía no hay velas suficientes de esta temporalidad';

/**
 * Elementos del selector de temporalidad, siempre las 8 en orden. Con `summary` (la respuesta de
 * `/technical/summary`) cada una lleva su señal global y las que no tienen datos quedan
 * deshabilitadas; sin él (la API no lo dio) solo se deshabilitan las intradía de un instrumento sin
 * datos intradía.
 */
export function buildSelectorItems(
  summary: TechnicalSummaryResponse | null,
  hasIntraday: boolean,
): SelectorItem[] {
  return TECHNICAL_TIMEFRAMES.map((interval) => {
    const label = TIMEFRAME_LABELS[interval];
    if (!hasIntraday && isIntraday(interval)) {
      return { interval, label, available: false, reason: DAILY_ONLY_REASON, overall: null };
    }
    const entry = summary?.items.find((item) => item.interval === interval);
    if (summary && (!entry || !entry.available)) {
      return { interval, label, available: false, reason: NO_CANDLES_REASON, overall: null };
    }
    return { interval, label, available: true, overall: entry?.overall ?? null };
  });
}
