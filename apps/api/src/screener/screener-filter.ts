import {
  SCREENER_MAX_ROWS,
  activeScreenerKeys,
  compareScreenerRows,
  type ScreenerFilterKey,
  type ScreenerQuery,
  type ScreenerRangeKey,
  type ScreenerRow,
} from '@invertir/shared';

/** Qué le pasa a una fila con la consulta. */
type Verdict = 'match' | 'missing' | 'out';

/** Lo que sale de filtrar y ordenar el universo. */
export interface FilterOutcome {
  /** Filas ordenadas, como mucho `limit`. */
  rows: ScreenerRow[];
  /** `true` si había más filas que `limit`. */
  truncated: boolean;
  /** Valores que cumplen todos los filtros, antes de recortar. */
  matched: number;
  /** Valores que solo quedan fuera porque les falta el dato de algún filtro activo. */
  missingData: number;
}

/** El número de una fila para un campo de rango, o `null` si falta o no es finito. */
function numberOf(row: ScreenerRow, key: ScreenerRangeKey): number | null {
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Evalúa una fila:
 * - `out`: no cumple algún filtro con los datos que tiene (tipo, bolsa, «mis valores» o un dato
 *   presente que no entra en el rango, la media o la industria).
 * - `missing`: cumple todo lo que se puede comprobar, pero le falta el dato de algún filtro activo.
 * - `match`: cumple todos.
 */
function evaluate(
  row: ScreenerRow,
  query: ScreenerQuery,
  keys: readonly ScreenerFilterKey[],
): Verdict {
  if (query.types.length > 0 && !query.types.includes(row.type)) return 'out';
  if (query.exchanges.length > 0 && !query.exchanges.includes(row.exchange)) return 'out';
  if (query.mine && !row.mine) return 'out';

  let missing = false;
  for (const key of keys) {
    if (key === 'sma50' || key === 'sma200') {
      const above = key === 'sma50' ? row.aboveSma50 : row.aboveSma200;
      if (above === null) {
        missing = true;
      } else if (above !== (query[key] === 'above')) {
        return 'out';
      }
    } else if (key === 'industry') {
      if (row.industry === null) missing = true;
      else if (!query.industries.includes(row.industry)) return 'out';
    } else {
      const value = numberOf(row, key);
      if (value === null) {
        missing = true;
        continue;
      }
      const range = query.ranges[key];
      if (range?.min !== undefined && value < range.min) return 'out';
      if (range?.max !== undefined && value > range.max) return 'out';
    }
  }
  return missing ? 'missing' : 'match';
}

/**
 * Filtra y ordena el universo con una consulta:
 * - Todos los filtros se combinan con Y.
 * - Un valor al que le falta el dato de un filtro activo ({@link activeScreenerKeys}) queda fuera; si
 *   ese es su único motivo, cuenta en `missingData`.
 * - `above` es `aboveSma50`/`aboveSma200` verdadero y `below`, falso (un precio igual a la media
 *   cuenta como «por debajo», como en la columna).
 * - Se ordena con `compareScreenerRows` (los vacíos, siempre al final) y se recorta a `limit`.
 *
 * @param rows El universo, con `mine` ya puesto.
 */
export function filterScreenerRows(
  rows: readonly ScreenerRow[],
  query: ScreenerQuery,
  limit: number = SCREENER_MAX_ROWS,
): FilterOutcome {
  const keys = activeScreenerKeys(query);
  const matches: ScreenerRow[] = [];
  let missingData = 0;
  for (const row of rows) {
    const verdict = evaluate(row, query, keys);
    if (verdict === 'match') matches.push(row);
    else if (verdict === 'missing') missingData += 1;
  }
  matches.sort((a, b) => compareScreenerRows(a, b, query.sort));
  return {
    rows: matches.slice(0, limit),
    truncated: matches.length > limit,
    matched: matches.length,
    missingData,
  };
}

/** Valores distintos de una lista de textos, ordenados por punto de código (`null` no cuenta). */
export function distinctSorted(values: Iterable<string | null>): string[] {
  const distinct = new Set<string>();
  for (const value of values) if (value !== null) distinct.add(value);
  return [...distinct].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
