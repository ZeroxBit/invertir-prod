/**
 * Zona horaria del sistema donde corre la API (la del proceso: la variable `TZ` o la del sistema).
 * La app es local y de un solo usuario, y la web calcula "hoy" con la hora local del navegador, que
 * es la de la misma máquina: "hoy" se decide aquí (no en UTC, donde de noche ya sería mañana, ni en
 * una zona fija, que rechazaría como futura una operación de hoy durante la hora de diferencia).
 * Se lee en cada llamada, de modo que un cambio de `TZ` en el proceso se nota.
 */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/** Primera fecha admitida en las operaciones. */
export const MIN_TRANSACTION_DATE = '1970-01-01';

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `true` si es una fecha de calendario real con formato `YYYY-MM-DD` (no `2026-02-30`). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE_PATTERN.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

const MONTH_NAMES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

/**
 * Una fecha `YYYY-MM-DD` escrita para leerla en un mensaje: `2026-03-01` pasa a `1 de marzo de 2026`.
 * Sin `Intl`: los nombres no dependen de los datos de idioma de cada instalación de Node. Lo que no
 * sea una fecha de calendario real se devuelve tal cual.
 */
export function formatLongDate(date: string): string {
  if (!isIsoDate(date)) return date;
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return `${day} de ${MONTH_NAMES[month - 1]} de ${year}`;
}

/** Formateadores por zona horaria: crearlos es lo caro. */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** Fecha de calendario (`YYYY-MM-DD`) que es en `timeZone` en el instante `instant`. */
export function dateInZone(instant: Date, timeZone: string): string {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(instant)) parts[part.type] = part.value;
  return `${parts['year']}-${parts['month']}-${parts['day']}`;
}

/**
 * "Hoy" para el usuario: la fecha actual en la zona horaria del sistema (ver {@link systemTimeZone}) o,
 * si se indica, en `timeZone`. `now` es el reloj de la API (inyectable en los tests).
 */
export function todayForUser(now: Date, timeZone: string = systemTimeZone()): string {
  return dateInZone(now, timeZone);
}

/** La fecha `YYYY-MM-DD` como `Date` a las 00:00 UTC (lo que Prisma guarda en una columna `DATE`). */
export function dateOnly(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

/** La fecha de una columna `DATE` de Prisma como `YYYY-MM-DD`. */
export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}
