import type { InstrumentType } from '@invertir/shared';

import { isIrishListed } from './ireland';

/** Zona horaria de la sesión de EE.UU. (la misma que usa la API para las velas diarias provisionales). */
const US_SESSION_TIMEZONE = 'America/New_York';

/** Formateador de fechas en Nueva York. Se crea una vez: construirlo es lo caro. */
const NEW_YORK_DATE = new Intl.DateTimeFormat('en-US', {
  timeZone: US_SESSION_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Fecha (`YYYY-MM-DD`) de un instante en la zona horaria de Nueva York. */
function newYorkDate(instant: Date): string {
  let year = '';
  let month = '';
  let day = '';
  for (const part of NEW_YORK_DATE.formatToParts(instant)) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year}-${month}-${day}`;
}

/**
 * Fecha de la sesión (`YYYY-MM-DD`) a la que pertenece una cotización, según el instante en que el
 * proveedor la actualizó.
 *
 * - Divisas, criptomonedas y materias primas: la fecha UTC (cotizan casi 24 horas y no tienen una
 *   sesión que anclar).
 * - ETF irlandeses (los de la lista curada, ver {@link isIrishListed}): la fecha UTC, porque Alpha
 *   Vantage pone `updatedAt` a las 00:00 UTC de la sesión; en Nueva York caería el día anterior.
 * - El resto (acciones, ETF, índices y bonos de EE.UU.): la fecha en `America/New_York`. La sesión
 *   de las 15:00 ET de un día de verano son las 19:00 UTC y, tras el cierre, la fecha UTC ya puede
 *   ser la del día siguiente.
 *
 * Es la misma convención que `provisionalTimezoneFor` de la API para las velas diarias.
 *
 * @param symbol Símbolo canónico del instrumento (`CSPX.L`).
 * @param type Tipo de instrumento.
 * @param updatedAt Momento de la cotización.
 * @throws {RangeError} Si `updatedAt` no es una fecha válida.
 *
 * @example
 * quoteSessionDate('AAPL', 'stock', new Date('2026-12-08T01:30:00Z')); // '2026-12-07'
 * quoteSessionDate('CSPX.L', 'etf', new Date('2026-12-07T00:00:00Z')); // '2026-12-07'
 * quoteSessionDate('BTC/USD', 'crypto', new Date('2026-12-08T01:30:00Z')); // '2026-12-08'
 */
export function quoteSessionDate(symbol: string, type: InstrumentType, updatedAt: Date): string {
  if (Number.isNaN(updatedAt.getTime())) {
    throw new RangeError('quoteSessionDate: la fecha de la cotización no es válida');
  }
  const utc =
    type === 'forex' || type === 'crypto' || type === 'commodity' || isIrishListed(symbol);
  return utc ? updatedAt.toISOString().slice(0, 10) : newYorkDate(updatedAt);
}
