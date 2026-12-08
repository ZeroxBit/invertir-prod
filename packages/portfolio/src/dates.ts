/** Milisegundos de un día. */
const DAY_MS = 86_400_000;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Número de día (días desde 1970-01-01, UTC) de una fecha `YYYY-MM-DD`. No valida el formato: con
 * un texto que no es una fecha devuelve `NaN`. Úsalo con fechas ya validadas ({@link assertIsoDate}).
 */
export function dayNumber(date: string): number {
  return (
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) /
    DAY_MS
  );
}

/**
 * Comprueba que un texto es una fecha real en formato `YYYY-MM-DD`.
 *
 * @param what Qué fecha es, para el mensaje de error.
 * @throws {RangeError} Si no lo es (por ejemplo, `2026-02-30`).
 */
export function assertIsoDate(date: string, what: string): void {
  const match = ISO_DATE.exec(date);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ) {
      return;
    }
  }
  throw new RangeError(`${what} no es una fecha YYYY-MM-DD válida: "${date}"`);
}

/**
 * Índice del primer elemento cuya fecha es MAYOR O IGUAL que `date` (`items.length` si no hay).
 * `items` debe estar ordenado por fecha ascendente.
 */
export function lowerBound<T>(
  items: readonly T[],
  date: string,
  dateOf: (item: T) => string,
): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (dateOf(items[middle] as T) < date) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Índice del último elemento cuya fecha es MENOR O IGUAL que `date` (`-1` si no hay). `items` debe
 * estar ordenado por fecha ascendente.
 */
export function lastAtOrBefore<T>(
  items: readonly T[],
  date: string,
  dateOf: (item: T) => string,
): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (dateOf(items[middle] as T) <= date) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
