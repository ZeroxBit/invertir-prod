/** Lo que lleva la URL del calendario. */
export interface CalendarLink {
  /** Lunes de la semana (`?semana=`); sin él, la URL sigue "la semana de hoy". */
  week?: string | null;
  /** Solo mis valores (`?ver=mios`). */
  mineOnly?: boolean;
  /** Incluye las empresas sin estimaciones (`?todas=1`). */
  includeAll?: boolean;
}

/** Ruta del calendario con la semana y los filtros indicados (`/calendario?semana=2026-12-07&ver=mios`). */
export function calendarHref({ week, mineOnly, includeAll }: CalendarLink = {}): string {
  const params = new URLSearchParams();
  if (week) params.set('semana', week);
  if (mineOnly) params.set('ver', 'mios');
  if (includeAll) params.set('todas', '1');
  const query = params.toString();
  return query === '' ? '/calendario' : `/calendario?${query}`;
}

/** Los filtros de la URL: `?ver=mios` y `?todas=1` (cualquier otro valor equivale a no ponerlos). */
export function parseCalendarFilters(params: {
  ver?: string | string[];
  todas?: string | string[];
}): { mineOnly: boolean; includeAll: boolean } {
  return { mineOnly: params.ver === 'mios', includeAll: params.todas === '1' };
}
