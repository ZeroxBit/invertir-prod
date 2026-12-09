import { BadRequestException } from '@nestjs/common';
import {
  EARNINGS_CALENDAR_FUTURE_DAYS,
  EARNINGS_CALENDAR_MAX_RANGE_DAYS,
  EARNINGS_CALENDAR_PAST_DAYS,
  addCalendarDays,
  weekStart,
} from '@invertir/shared';

import { dateOnly } from '../common/dates';

/** Días que se piden si solo se indica una de las dos fechas: la otra es esos días antes o después. */
export const SINGLE_DATE_SPAN_DAYS = 6;

/**
 * Días que puede abarcar como máximo el rango de un símbolo, contando `from` y `to`: todo lo que se
 * descarga, de hace {@link EARNINGS_CALENDAR_PAST_DAYS} días a dentro de
 * {@link EARNINGS_CALENDAR_FUTURE_DAYS} (la ficha pide de hoy a hoy + 91).
 */
export const SYMBOL_MAX_RANGE_DAYS =
  EARNINGS_CALENDAR_PAST_DAYS + EARNINGS_CALENDAR_FUTURE_DAYS + 1;

/** Mensaje del 400 de un rango demasiado largo sin símbolo. */
export const RANGE_TOO_LONG_ERROR = `El rango no puede pasar de ${EARNINGS_CALENDAR_MAX_RANGE_DAYS} días contando from y to; con symbol puede llegar a ${SYMBOL_MAX_RANGE_DAYS}`;

/** Mensaje del 400 de un rango demasiado largo con símbolo. */
export const SYMBOL_RANGE_TOO_LONG_ERROR = `El rango de un símbolo no puede pasar de ${SYMBOL_MAX_RANGE_DAYS} días contando from y to`;

/** Mensaje del 400 de un rango al revés. */
export const RANGE_REVERSED_ERROR = 'to no puede ser anterior a from';

/** Mensaje del 400 de una fecha que, al sumarle o restarle días, se sale del calendario. */
export const DATE_OUT_OF_RANGE_ERROR = 'La fecha pedida queda fuera del rango de fechas admitido';

/** Número de días de calendario de `from` a `to` (sin contar `from`): 0 si son el mismo día. */
export function calendarDaysBetween(from: string, to: string): number {
  return Math.round((dateOnly(to).getTime() - dateOnly(from).getTime()) / 86_400_000);
}

/** Suma días a una fecha de calendario; fuera del calendario (años 0001 a 9999) da un 400. */
function shift(date: string, days: number): string {
  try {
    return addCalendarDays(date, days);
  } catch {
    throw new BadRequestException(DATE_OUT_OF_RANGE_ERROR);
  }
}

/**
 * El rango de fechas (`from` y `to` incluidos) que pide una consulta del calendario:
 *
 * - Sin fechas: la semana de `today` (de lunes a domingo).
 * - Con una sola: la otra es 6 días después (`from`) o antes (`to`).
 * - Con las dos: tal cual; `to` no puede ser anterior a `from`.
 *
 * Sin `symbol` el rango abarca como mucho {@link EARNINGS_CALENDAR_MAX_RANGE_DAYS} días; con él,
 * {@link SYMBOL_MAX_RANGE_DAYS}. Son fechas de calendario (`YYYY-MM-DD`) ya validadas: no pasan por
 * ninguna zona horaria.
 *
 * @param today El día de hoy del usuario (`YYYY-MM-DD`).
 * @throws {BadRequestException} Si el rango está al revés o es demasiado largo.
 */
export function resolveCalendarRange(
  query: { from?: string; to?: string; symbol?: string },
  today: string,
): { from: string; to: string } {
  let { from, to } = query;
  if (from === undefined && to === undefined) {
    from = weekStart(today);
    to = shift(from, SINGLE_DATE_SPAN_DAYS);
  } else if (to === undefined && from !== undefined) {
    to = shift(from, SINGLE_DATE_SPAN_DAYS);
  } else if (from === undefined && to !== undefined) {
    from = shift(to, -SINGLE_DATE_SPAN_DAYS);
  }
  if (from === undefined || to === undefined) throw new Error('unreachable');

  const days = calendarDaysBetween(from, to) + 1;
  if (days < 1) throw new BadRequestException(RANGE_REVERSED_ERROR);
  if (query.symbol === undefined) {
    if (days > EARNINGS_CALENDAR_MAX_RANGE_DAYS)
      throw new BadRequestException(RANGE_TOO_LONG_ERROR);
  } else if (days > SYMBOL_MAX_RANGE_DAYS) {
    throw new BadRequestException(SYMBOL_RANGE_TOO_LONG_ERROR);
  }
  return { from, to };
}
