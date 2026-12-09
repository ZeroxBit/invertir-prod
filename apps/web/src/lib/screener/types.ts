import type { SavedScreen, ScreenerResponse } from '@invertir/shared';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Comprueba que una respuesta tiene la forma de `GET /screener` (filas, contadores y opciones). Una
 * respuesta de otra cosa (un proxy, otra versión de la API) no debe llegar a la pantalla.
 */
export function isScreenerResponse(value: unknown): value is ScreenerResponse {
  if (!isObject(value)) return false;
  const { rows, universe, matched, missingData, truncated, options, pricesAsOf } = value;
  return (
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        isObject(row) &&
        typeof row.symbol === 'string' &&
        typeof row.name === 'string' &&
        Array.isArray(row.sparkline),
    ) &&
    typeof universe === 'number' &&
    typeof matched === 'number' &&
    typeof missingData === 'number' &&
    typeof truncated === 'boolean' &&
    isObject(options) &&
    Array.isArray(options.exchanges) &&
    Array.isArray(options.industries) &&
    (pricesAsOf === null || typeof pricesAsOf === 'string')
  );
}

/** Comprueba que un valor es un filtro guardado (`id`, `name` y `params`). */
export function isSavedScreen(value: unknown): value is SavedScreen {
  return (
    isObject(value) &&
    typeof value.id === 'number' &&
    typeof value.name === 'string' &&
    typeof value.params === 'string'
  );
}

/** Comprueba que un valor es la lista de filtros guardados. */
export function isSavedScreenList(value: unknown): value is SavedScreen[] {
  return Array.isArray(value) && value.every(isSavedScreen);
}
