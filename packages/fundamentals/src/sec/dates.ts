/** Días de calendario desde el 1 de enero de 1970 (UTC) de una fecha `YYYY-MM-DD`. `NaN` si no es válida. */
export function toDay(iso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return Number.NaN;
  const ms = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(ms) ? Number.NaN : Math.round(ms / 86_400_000);
}

/** Fecha `YYYY-MM-DD` de un número de día (ver {@link toDay}). */
export function fromDay(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

/** Convierte un día `YYYY-MM-DD` en un instante ISO 8601 (medianoche UTC): la SEC solo informa el día. */
export function dayToIso(iso: string): string {
  return `${iso}T00:00:00.000Z`;
}
