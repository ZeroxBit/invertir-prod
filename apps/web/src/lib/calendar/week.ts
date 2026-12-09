import {
  EARNINGS_CALENDAR_RETENTION_DAYS,
  addCalendarDays,
  isCalendarDate,
  weekStart,
} from '@invertir/shared';

/**
 * Semanas del calendario. Todo son DÍAS DE CALENDARIO en texto `YYYY-MM-DD` (el día de Nueva York):
 * nunca pasan por `Date` ni por una zona horaria, así que ningún día se desplaza. La semana va de
 * lunes a domingo y se identifica por su lunes.
 */

/** Primer y último año que se aceptan en `?semana=`: fuera de ahí la fecha se ignora (sin errores de rango). */
const MIN_YEAR = 1970;
const MAX_YEAR = 2100;

/**
 * El lunes de la semana de `?semana=`, o `null` si falta o no es una fecha real. Cualquier día de la
 * semana vale: `2026-12-09` (miércoles) da `2026-12-07`.
 */
export function parseWeekParam(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string' || !isCalendarDate(value)) return null;
  const year = Number(value.slice(0, 4));
  if (year < MIN_YEAR || year > MAX_YEAR) return null;
  return weekStart(value);
}

/** El lunes siguiente a una semana (o el lunes anterior con `-1`). */
export function shiftWeek(week: string, weeks: number): string {
  return addCalendarDays(week, weeks * 7);
}

/** El domingo de la semana que empieza el lunes `week`. */
export function weekEnd(week: string): string {
  return addCalendarDays(week, 6);
}

/**
 * La semana que se enseña si no hay `?semana=`: la de hoy y, si hoy es sábado o domingo (la bolsa
 * está cerrada), la siguiente. `today` es el día de calendario de quien mira.
 */
export function defaultWeek(today: string): string {
  const monday = weekStart(today);
  // Las fechas `YYYY-MM-DD` se ordenan como texto: desde el sábado de esa semana es fin de semana.
  return today >= addCalendarDays(monday, 5) ? addCalendarDays(monday, 7) : monday;
}

/** Los siete días de la semana, de lunes a domingo. */
export function weekDays(week: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addCalendarDays(week, index));
}

/** Cómo está una semana respecto a los días con datos descargados (`coverage` de la API). */
export type WeekCoverage =
  /** Todavía no se ha descargado ningún día. */
  | { kind: 'none' }
  /** La semana entera es anterior al primer día descargado (`from`). */
  | { kind: 'before'; from: string }
  /** La semana entera es posterior al último día descargado (`to`). */
  | { kind: 'after'; to: string }
  /**
   * La semana toca los días con datos. `startsBefore` es el primer día descargado si la semana
   * empieza antes de él, y `endsAfter` el último si la semana acaba después: faltan esos días.
   */
  | { kind: 'covered'; startsBefore: string | null; endsAfter: string | null };

/** Compara una semana (su lunes) con el rango de días descargados. */
export function weekCoverage(
  week: string,
  coverage: { from: string | null; to: string | null },
): WeekCoverage {
  const { from, to } = coverage;
  if (from === null || to === null) return { kind: 'none' };
  const end = weekEnd(week);
  if (end < from) return { kind: 'before', from };
  if (week > to) return { kind: 'after', to };
  return {
    kind: 'covered',
    startsBefore: week < from ? from : null,
    endsAfter: end > to ? to : null,
  };
}

/**
 * ¿Es la semana tan antigua que el calendario ya no la guarda? Sí si su domingo es anterior a
 * `today` menos {@link EARNINGS_CALENDAR_RETENTION_DAYS} días. `today` es el día de calendario de
 * quien mira.
 */
export function isBeyondRetention(week: string, today: string): boolean {
  return weekEnd(week) < addCalendarDays(today, -EARNINGS_CALENDAR_RETENTION_DAYS);
}
