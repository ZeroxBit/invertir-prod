import {
  SCREENER_DEFAULT_VIEW,
  getScreenerField,
  serializeScreenerParams,
  type ScreenerQuery,
  type ScreenerSort,
  type ScreenerSortKey,
  type ScreenerView,
} from '@invertir/shared';

/** Ruta de la página del filtro de acciones. */
export const SCREENER_PATH = '/screener';

/** Ruta con una cadena de consulta ya canónica (la de `serializeScreenerParams`); vacía es la ruta a secas. */
export function hrefFromParams(params: string): string {
  return params === '' ? SCREENER_PATH : `${SCREENER_PATH}?${params}`;
}

/** Ruta de una consulta, escrita con el serializador de `@invertir/shared` (el mismo de la API). */
export function screenerHref(query: ScreenerQuery): string {
  return hrefFromParams(serializeScreenerParams(query));
}

/**
 * El orden que sale al pulsar la cabecera de `field`: si ya se ordenaba por él, la dirección
 * contraria; si no, la dirección por defecto del campo (el texto de la A a la Z, lo demás de mayor
 * a menor).
 */
export function nextSort(current: ScreenerSort, field: ScreenerSortKey): ScreenerSort {
  if (current.field === field) return { field, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { field, dir: getScreenerField(field).defaultDirection };
}

/** Ruta de la misma consulta ordenada por otra columna (o con el orden invertido). */
export function sortHref(query: ScreenerQuery, field: ScreenerSortKey): string {
  return screenerHref({ ...query, sort: nextSort(query.sort, field) });
}

/** Ruta de la misma consulta en otra vista. */
export function viewHref(query: ScreenerQuery, view: ScreenerView): string {
  return screenerHref({ ...query, view: view === SCREENER_DEFAULT_VIEW ? undefined : view });
}

/** La misma consulta sin ningún filtro, conservando la vista y el orden. */
export function withoutFilters(query: ScreenerQuery): ScreenerQuery {
  return {
    types: [],
    exchanges: [],
    industries: [],
    ranges: {},
    mine: false,
    sort: query.sort,
    view: query.view,
  };
}

/** Lo que identifica los FILTROS de una consulta (sin orden ni vista), para saber cuándo cambiaron. */
export function filtersKey(query: ScreenerQuery): string {
  return serializeScreenerParams({
    ...query,
    sort: { field: 'marketCap', dir: 'desc' },
    view: undefined,
  });
}
