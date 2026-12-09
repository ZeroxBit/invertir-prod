import {
  EARNINGS_CALENDAR_FUTURE_DAYS,
  addCalendarDays,
  compareEarningsItems,
  isCalendarDate,
  type EarningsCalendarItem,
  type EarningsCalendarResponse,
} from '@invertir/shared';
import { getEarningsCalendar } from '@/lib/api';
import { weekEnd } from './week';
import { isCalendarResponse } from './types';

/** Espera máxima de la API para el calendario del servidor: con la API colgada se ve antes el error. */
const CALENDAR_TIMEOUT_MS = 5_000;

/** Espera máxima para la fila de la ficha: no debe retrasarla. */
const NEXT_EARNINGS_TIMEOUT_MS = 4_000;

/**
 * La semana del lunes `week` para pintarla en el servidor, o `null` si no se pudo pedir (API caída,
 * lenta o con una respuesta que no es el calendario). NUNCA lanza: el navegador vuelve a intentarlo.
 */
export async function loadCalendarWeek(
  week: string,
  timeoutMs = CALENDAR_TIMEOUT_MS,
): Promise<EarningsCalendarResponse | null> {
  try {
    const response = await getEarningsCalendar(
      { from: week, to: weekEnd(week) },
      { cache: 'no-store', timeoutMs },
    );
    return isCalendarResponse(response) ? response : null;
  } catch {
    return null;
  }
}

/**
 * La primera presentación de resultados de una empresa desde `today` (un día de calendario) y dentro
 * de los próximos {@link EARNINGS_CALENDAR_FUTURE_DAYS} días, o `null` si no hay ninguna o no se pudo
 * pedir. Se saltan las que ya tienen BPA o ingresos reales, porque ya se publicaron (hoy mismo, una
 * empresa que presentó antes de la apertura). NUNCA lanza: es un añadido de la ficha y no debe
 * romperla.
 */
export async function loadNextEarnings(
  symbol: string,
  today: string,
  timeoutMs = NEXT_EARNINGS_TIMEOUT_MS,
): Promise<EarningsCalendarItem | null> {
  try {
    const response = await getEarningsCalendar(
      { symbol, from: today, to: addCalendarDays(today, EARNINGS_CALENDAR_FUTURE_DAYS) },
      { cache: 'no-store', timeoutMs },
    );
    if (!isCalendarResponse(response)) return null;
    // La API ya ordena; se vuelve a ordenar por si acaso. Se descarta lo anterior a hoy, lo de otra
    // empresa y lo que ya se publicó.
    const upcoming = response.items
      .filter(
        (item) =>
          item.symbol === symbol &&
          isCalendarDate(item.date) &&
          item.date >= today &&
          item.epsActual === null &&
          item.revenueActual === null,
      )
      .sort(compareEarningsItems);
    return upcoming[0] ?? null;
  } catch {
    return null;
  }
}
