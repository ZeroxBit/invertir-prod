import { quoteSessionDate, supportsIntraday } from '@invertir/market-data';
import type { InstrumentType } from '@invertir/shared';

import { dateInZone } from '../common/dates';

/** Zona horaria con la que se compara el día del precio más reciente (la de la sesión de EE.UU.). */
const REFERENCE_TIME_ZONE = 'America/New_York';

const DAY_MS = 86_400_000;

/**
 * Días hábiles de margen de cada tipo de valor antes de marcarlo como viejo: ninguno para los que
 * cotizan durante la sesión de EE.UU. y uno para los de solo cierre diario (los ETF irlandeses), que
 * se cierran en Londres y llegan con un día de desfase.
 */
export const STALE_MARGIN_BUSINESS_DAYS = { intraday: 0, dailyOnly: 1 } as const;

/**
 * Número de día hábil (lunes a viernes) de una fecha de calendario `YYYY-MM-DD`: crece de uno en
 * uno por cada día hábil, de modo que restar dos da los días hábiles que los separan. El sábado y el
 * domingo cuentan como el viernes anterior.
 *
 * @example
 * businessDayNumber('2026-12-11') - businessDayNumber('2026-12-10'); // 1 (jueves a viernes)
 * businessDayNumber('2026-12-14') - businessDayNumber('2026-12-11'); // 1 (viernes a lunes)
 * businessDayNumber('2026-12-13') === businessDayNumber('2026-12-11'); // true (domingo = viernes)
 */
export function businessDayNumber(date: string): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
  // 1970-01-01 fue jueves: 1 es lunes ... 5 es viernes, 6 sábado y 7 domingo.
  const weekday = ((((dayNumber + 3) % 7) + 7) % 7) + 1;
  // 1969-12-29 fue lunes (día -3): las semanas se cuentan desde ese lunes.
  const monday = dayNumber - (weekday - 1);
  const week = (monday + 3) / 7;
  return week * 5 + Math.min(weekday, 5) - 1;
}

/** Día hábil (ver {@link businessDayNumber}) de la sesión a la que pertenece una cotización. */
export function quoteBusinessDay(symbol: string, type: InstrumentType, quotedAt: Date): number {
  return businessDayNumber(quoteSessionDate(symbol, type, quotedAt));
}

/** Día hábil de referencia de la respuesta: el del instante del precio más reciente, en Nueva York. */
export function referenceBusinessDay(pricesAsOf: Date): number {
  return businessDayNumber(dateInZone(pricesAsOf, REFERENCE_TIME_ZONE));
}

/**
 * Si el dato de un valor es viejo: su día hábil es anterior al de referencia ({@link
 * referenceBusinessDay}) en más días hábiles que su margen ({@link STALE_MARGIN_BUSINESS_DAYS}).
 * Un valor sin cotización (`quotedAt` nulo) no está viejo: no tiene dato.
 *
 * Así, el lunes por la mañana nada es viejo por haber cerrado el viernes si todo cerró el viernes,
 * y un ETF irlandés con el cierre del viernes de Londres no sale como viejo el lunes.
 */
export function isStale(
  symbol: string,
  type: InstrumentType,
  quotedAt: Date | null,
  pricesAsOf: Date | null,
): boolean {
  if (quotedAt === null || pricesAsOf === null) return false;
  const margin = supportsIntraday(symbol)
    ? STALE_MARGIN_BUSINESS_DAYS.intraday
    : STALE_MARGIN_BUSINESS_DAYS.dailyOnly;
  return referenceBusinessDay(pricesAsOf) - quoteBusinessDay(symbol, type, quotedAt) > margin;
}

/** El instante de cotización más reciente, o `null` si no hay ninguno. */
export function latestQuotedAt(quotedAts: Iterable<Date | null>): Date | null {
  let latest: Date | null = null;
  for (const quotedAt of quotedAts) {
    if (quotedAt !== null && (latest === null || quotedAt.getTime() > latest.getTime())) {
      latest = quotedAt;
    }
  }
  return latest;
}
