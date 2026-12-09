import type { EarningsCalendarItem } from '@invertir/shared';

import type { CalendarRow } from './calendar.types';

/**
 * Una fila del calendario como la devuelve la API. `mine` es `true` si el símbolo está en
 * `mySymbols` (favoritos y posiciones abiertas); el instrumento es `null` si la empresa no está en
 * el catálogo.
 */
export function toCalendarItem(
  row: CalendarRow,
  mySymbols: ReadonlySet<string>,
): EarningsCalendarItem {
  return {
    symbol: row.symbol,
    date: row.date,
    hour: row.hour,
    fiscalYear: row.fiscalYear,
    fiscalQuarter: row.fiscalQuarter,
    epsEstimate: row.epsEstimate,
    epsActual: row.epsActual,
    revenueEstimate: row.revenueEstimate,
    revenueActual: row.revenueActual,
    instrument: row.name !== null && row.type !== null ? { name: row.name, type: row.type } : null,
    mine: mySymbols.has(row.symbol),
  };
}
