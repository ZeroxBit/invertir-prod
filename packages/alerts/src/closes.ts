import { TECHNICAL_MAX_CANDLES, type AlertCondition } from '@invertir/shared';

import type { DailyClose } from './types';

/**
 * Cuántos cierres diarios guardados hacen falta para evaluar una condición:
 * - precio y cambio %: ninguno;
 * - media móvil: el periodo;
 * - RSI: {@link TECHNICAL_MAX_CANDLES}, las mismas velas con las que la página de análisis técnico
 *   calcula el RSI (el suavizado de Wilder depende de dónde empieza la serie).
 */
export function closesNeeded(condition: AlertCondition): number {
  switch (condition.kind) {
    case 'price':
    case 'change_percent':
      return 0;
    case 'sma':
      return condition.period;
    case 'rsi':
      return TECHNICAL_MAX_CANDLES;
  }
}

/**
 * Añade la cotización a los cierres diarios como vela de la sesión en curso:
 * - si la última vela es de esa sesión, sustituye su cierre por el precio;
 * - si la sesión es posterior, añade una vela nueva;
 * - si es anterior (cotización vieja), no cambia nada.
 *
 * No modifica la entrada: devuelve una copia.
 *
 * @param closes Cierres diarios en orden ascendente de fecha.
 * @param sessionDate Fecha de la sesión de la cotización (`YYYY-MM-DD`).
 * @param price Último precio.
 */
export function withCurrentSession(
  closes: readonly DailyClose[],
  sessionDate: string,
  price: number,
): DailyClose[] {
  const result = [...closes];
  const last = result[result.length - 1];
  if (last === undefined || last.date < sessionDate) {
    result.push({ date: sessionDate, close: price });
  } else if (last.date === sessionDate) {
    result[result.length - 1] = { date: sessionDate, close: price };
  }
  return result;
}
