import { rsi, sma } from '@invertir/indicators';
import {
  ALERT_RSI_PERIOD,
  TECHNICAL_MAX_CANDLES,
  type AlertCondition,
  type AlertDirection,
} from '@invertir/shared';

import { withCurrentSession } from './closes';
import type { AlertObservation, ObserveInput } from './types';

/** Un umbral escrito como texto decimal; `NaN` si no es un número. */
function parseThreshold(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? Number.NaN : Number(trimmed);
}

/** Se cumple al pasar por encima (`>=`) o por debajo (`<=`) del umbral. */
function crossed(direction: AlertDirection, value: number, threshold: number): boolean {
  return direction === 'above' ? value >= threshold : value <= threshold;
}

/** El último valor de una serie de indicadores, o `null` si no lo hay. */
function lastOf(series: readonly (number | null)[]): number | null {
  const last = series[series.length - 1];
  return last === undefined ? null : last;
}

/**
 * Observa una alerta: el valor de lo que mide, con qué se compara y si se cumple ahora. Devuelve `null`
 * si no hay datos suficientes (por ejemplo, menos cierres de los que pide el RSI o la media) o si algún
 * valor no es finito.
 *
 * - `price`: `value` = precio; se cumple con `>=` (por encima) o `<=` (por debajo) del umbral.
 * - `change_percent`: `value` = cambio % del día en puntos (`3.2` es un 3,2 %, igual que el umbral
 *   `"3"`); mismas comparaciones.
 * - `rsi`: `value` = RSI(14) diario sobre los últimos {@link TECHNICAL_MAX_CANDLES} cierres, con la
 *   cotización como vela en curso: el mismo que enseña la página de análisis técnico.
 * - `sma`: `value` = precio y `reference` = media simple de los últimos `period` cierres (con la
 *   cotización como vela en curso); se cumple con `>` o `<` estrictos.
 *
 * En `price`, `change_percent` y `rsi`, `reference` es `null`.
 */
export function observeAlert(
  condition: AlertCondition,
  input: ObserveInput,
): AlertObservation | null {
  switch (condition.kind) {
    case 'price': {
      const threshold = parseThreshold(condition.threshold);
      if (!Number.isFinite(input.price) || !Number.isFinite(threshold)) return null;
      return {
        value: input.price,
        reference: null,
        met: crossed(condition.direction, input.price, threshold),
      };
    }
    case 'change_percent': {
      const threshold = parseThreshold(condition.threshold);
      if (!Number.isFinite(input.changePercent) || !Number.isFinite(threshold)) return null;
      return {
        value: input.changePercent,
        reference: null,
        met: crossed(condition.direction, input.changePercent, threshold),
      };
    }
    case 'rsi': {
      const threshold = parseThreshold(condition.threshold);
      if (!Number.isFinite(input.price) || !Number.isFinite(threshold)) return null;
      const closes = withCurrentSession(input.closes, input.sessionDate, input.price)
        .slice(-TECHNICAL_MAX_CANDLES)
        .map((candle) => candle.close);
      const value = lastOf(rsi(closes, ALERT_RSI_PERIOD));
      if (value === null || !Number.isFinite(value)) return null;
      return { value, reference: null, met: crossed(condition.direction, value, threshold) };
    }
    case 'sma': {
      if (!Number.isFinite(input.price)) return null;
      const closes = withCurrentSession(input.closes, input.sessionDate, input.price)
        .slice(-condition.period)
        .map((candle) => candle.close);
      const average = lastOf(sma(closes, condition.period));
      if (average === null || !Number.isFinite(average)) return null;
      const met = condition.direction === 'above' ? input.price > average : input.price < average;
      return { value: input.price, reference: average, met };
    }
  }
}
