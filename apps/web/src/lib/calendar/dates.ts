import { addCalendarDays, isCalendarDate } from '@invertir/shared';
import { LOCALE } from '@/lib/format';
import { weekEnd } from './week';

/**
 * Textos de los días del calendario. Un día es un texto `YYYY-MM-DD` (el de Nueva York) y se muestra
 * tal cual: para ponerle nombre se usa el mediodía UTC de ese día y se formatea en UTC, de modo que
 * ninguna zona horaria (Lima, Madrid…) lo mueva al día anterior o al siguiente.
 */

let namesFormat: Intl.DateTimeFormat | undefined;

function numbers(key: string): { year: number; month: number; day: number } {
  const [year = 0, month = 1, day = 1] = key.split('-').map(Number);
  return { year, month, day };
}

/** Nombre del día de la semana y del mes (`miércoles`, `diciembre`) de un día de calendario. */
function names(key: string): { weekday: string; month: string } {
  const { year, month, day } = numbers(key);
  namesFormat ??= new Intl.DateTimeFormat(LOCALE, {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
  });
  const parts = namesFormat.formatToParts(new Date(Date.UTC(year, month - 1, day, 12)));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return { weekday: part('weekday'), month: part('month') };
}

/** `miércoles 9 de diciembre` (con el año si se pide: `viernes 1 de enero de 2027`). */
export function longDay(key: string, withYear = false): string {
  if (!isCalendarDate(key)) return key;
  const { year, day } = numbers(key);
  const { weekday, month } = names(key);
  const text = `${weekday} ${day} de ${month}`;
  return withYear ? `${text} de ${year}` : text;
}

/** `18 de noviembre` (con el año si se pide: `18 de noviembre de 2026`), sin día de la semana. */
export function dayMonth(key: string, withYear = false): string {
  if (!isCalendarDate(key)) return key;
  const { year, day } = numbers(key);
  const text = `${day} de ${names(key).month}`;
  return withYear ? `${text} de ${year}` : text;
}

/** Título de una semana: `Del 7 al 13 de diciembre de 2026` (con los meses y años que cruce). */
export function weekTitle(week: string): string {
  if (!isCalendarDate(week)) return week;
  const end = weekEnd(week);
  const start = numbers(week);
  const last = numbers(end);
  const startMonth = names(week).month;
  const endMonth = names(end).month;

  if (start.year !== last.year) {
    return `Del ${start.day} de ${startMonth} de ${start.year} al ${last.day} de ${endMonth} de ${last.year}`;
  }
  if (start.month !== last.month) {
    return `Del ${start.day} de ${startMonth} al ${last.day} de ${endMonth} de ${last.year}`;
  }
  return `Del ${start.day} al ${last.day} de ${endMonth} de ${last.year}`;
}

/** `Hoy`, `Mañana` o `Ayer` si el día lo es respecto a `today`; si no, `null`. */
export function relativeDay(key: string, today: string | null): string | null {
  if (today === null || !isCalendarDate(today)) return null;
  if (key === today) return 'Hoy';
  if (key === addCalendarDays(today, 1)) return 'Mañana';
  if (key === addCalendarDays(today, -1)) return 'Ayer';
  return null;
}

/**
 * Encabezado de un día: `Hoy · miércoles 9 de diciembre` o, si no es hoy, `viernes 11 de diciembre`.
 * Lleva el año solo si no es el de la semana que se enseña. `today` es el día de calendario de quien
 * mira, o `null` mientras no se conoce (en el servidor): entonces nunca hay "Hoy".
 */
export function dayHeading(
  key: string,
  { today, weekYear }: { today: string | null; weekYear: number },
) {
  const withYear = numbers(key).year !== weekYear;
  const date = longDay(key, withYear);
  const relative = relativeDay(key, today);
  return relative ? `${relative} · ${date}` : date;
}

/** Año de una semana (el de su lunes). */
export function weekYear(week: string): number {
  return numbers(week).year;
}
