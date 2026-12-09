import type { EarningsCalendarItem } from '@invertir/shared';
import { hasFigures } from './format';

export interface CalendarFilters {
  /** Solo mis valores (favoritos y posiciones abiertas). */
  mineOnly: boolean;
  /** Incluye las empresas sin estimaciones ni resultados. */
  includeAll: boolean;
}

export interface FilteredCalendar {
  /** Lo que se enseña, en el mismo orden que la API. */
  visible: EarningsCalendarItem[];
  /**
   * Empresas que el filtro "sin estimaciones" oculta (o ocultaría): sin BPA ni ingresos, estimados
   * o reales, y que no son mis valores. Si `mineOnly`, solo cuenta entre mis valores, que nunca se
   * ocultan: así que es 0.
   */
  withoutFigures: number;
}

/**
 * Aplica los filtros de la página:
 *
 * - "Mis valores" deja solo los marcados por la API (`mine`).
 * - Por defecto se ocultan las empresas sin BPA ni ingresos, estimados o reales (en su mayoría muy
 *   pequeñas). Mis valores NO se ocultan nunca: quien sigue una empresa quiere ver su fecha aunque
 *   los analistas no la cubran.
 */
export function filterItems(
  items: readonly EarningsCalendarItem[],
  { mineOnly, includeAll }: CalendarFilters,
): FilteredCalendar {
  const visible: EarningsCalendarItem[] = [];
  let withoutFigures = 0;
  for (const item of items) {
    if (mineOnly && !item.mine) continue;
    const hidden = !item.mine && !hasFigures(item);
    if (hidden) withoutFigures += 1;
    if (!hidden || includeAll) visible.push(item);
  }
  return { visible, withoutFigures };
}
