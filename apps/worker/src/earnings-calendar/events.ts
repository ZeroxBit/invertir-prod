import type { FinnhubCalendarEvent } from '@invertir/fundamentals';

import type { DayRange } from './days';

/** Símbolo como lo admite la tabla (el mismo patrón que `isValidSymbol`). */
const SYMBOL = /^[A-Z0-9][A-Z0-9./-]{0,19}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Número finito, o `null` (que la tabla admite). */
const finiteOrNull = (value: number | null): boolean => value === null || Number.isFinite(value);

/** Ingresos: finitos y no negativos, o `null`. */
const revenueOk = (value: number | null): boolean =>
  value === null || (Number.isFinite(value) && value >= 0);

/**
 * Indica si un evento cumple las reglas de los CHECK de `earnings_calendar` (migración
 * `earnings_calendar`) y cae dentro del rango pedido:
 *
 * - símbolo con el patrón de `isValidSymbol` y sin `..`;
 * - fecha `YYYY-MM-DD` dentro del rango;
 * - trimestre de 1 a 4 y año fiscal de 1990 a 2100 (o nulos);
 * - BPA finito e ingresos finitos y no negativos (o nulos).
 *
 * El cliente de Finnhub ya descarta lo inválido; esto es la segunda barrera, para que una fila que la
 * BD rechazaría no deshaga la transacción de un trozo entero.
 */
export function isValidCalendarEvent(event: FinnhubCalendarEvent, range: DayRange): boolean {
  if (!SYMBOL.test(event.symbol) || event.symbol.includes('..')) return false;
  if (!DAY.test(event.date) || event.date < range.from || event.date > range.to) return false;
  const { fiscalQuarter, fiscalYear } = event;
  if (
    fiscalQuarter !== null &&
    !(Number.isInteger(fiscalQuarter) && fiscalQuarter >= 1 && fiscalQuarter <= 4)
  )
    return false;
  if (
    fiscalYear !== null &&
    !(Number.isInteger(fiscalYear) && fiscalYear >= 1990 && fiscalYear <= 2100)
  )
    return false;
  return (
    finiteOrNull(event.epsEstimate) &&
    finiteOrNull(event.epsActual) &&
    revenueOk(event.revenueEstimate) &&
    revenueOk(event.revenueActual)
  );
}

/** Resultado de {@link prepareEvents}. */
export interface PreparedEvents {
  /** Eventos que se guardan: válidos y sin repetir (símbolo, día), en el orden recibido. */
  events: FinnhubCalendarEvent[];
  /** Los que incumplen las reglas de la BD y se descartan. */
  invalid: number;
}

/** Deja listos los eventos de un trozo: descarta los inválidos y los repetidos por (símbolo, día). */
export function prepareEvents(
  events: readonly FinnhubCalendarEvent[],
  range: DayRange,
): PreparedEvents {
  const seen = new Set<string>();
  const kept: FinnhubCalendarEvent[] = [];
  let invalid = 0;
  for (const event of events) {
    if (!isValidCalendarEvent(event, range)) {
      invalid++;
      continue;
    }
    const key = `${event.symbol}|${event.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(event);
  }
  return { events: kept, invalid };
}
