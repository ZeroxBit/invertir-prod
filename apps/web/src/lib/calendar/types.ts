import type { EarningsCalendarResponse } from '@invertir/shared';

/** Pide el calendario de una semana (la del lunes `week`). Debe respetar la señal. */
export type FetchCalendarWeek = (
  week: string,
  signal: AbortSignal,
) => Promise<EarningsCalendarResponse>;

/**
 * Comprueba que una respuesta tiene la forma del calendario (una lista, un estado y la cobertura).
 * Una respuesta de otra cosa (un proxy, una versión distinta de la API) no debe llegar a la pantalla.
 */
export function isCalendarResponse(value: unknown): value is EarningsCalendarResponse {
  if (typeof value !== 'object' || value === null) return false;
  const { items, state, coverage } = value as {
    items?: unknown;
    state?: unknown;
    coverage?: unknown;
  };
  return (
    Array.isArray(items) &&
    typeof state === 'object' &&
    state !== null &&
    typeof coverage === 'object' &&
    coverage !== null
  );
}
