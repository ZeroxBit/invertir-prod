/** Fechas de calendario `YYYY-MM-DD`, siempre en UTC (las velas diarias empiezan a las 00:00 UTC). */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Fecha más antigua que admite el filtro de históricos (el inicio del tiempo Unix). */
export const MIN_DATE = '1970-01-01';

/** `YYYY-MM-DD` de un instante, en UTC. */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Interpreta `YYYY-MM-DD` como una fecha real (a las 00:00 UTC). Devuelve `null` si el formato no
 * es ese o si la fecha no existe (`2026-02-30`, mes 13), o si es anterior a {@link MIN_DATE}.
 */
export function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real && value >= MIN_DATE ? date : null;
}

/**
 * Resta meses a una fecha `YYYY-MM-DD`. Si el día no existe en el mes resultante, queda en el
 * último día de ese mes (`2026-03-31` menos 1 mes es `2026-02-28`).
 */
export function subtractMonths(isoDate: string, months: number): string {
  const date = parseIsoDate(isoDate);
  if (!date) throw new Error(`Fecha inválida: "${isoDate}"`);
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return toIsoDate(target);
}
