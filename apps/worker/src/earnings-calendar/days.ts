import {
  addCalendarDays,
  EARNINGS_CALENDAR_FUTURE_DAYS,
  EARNINGS_CALENDAR_PAST_DAYS,
  EARNINGS_CALENDAR_RETENTION_DAYS,
} from '@invertir/shared';

/**
 * Aritmética de días de calendario (`YYYY-MM-DD`) del calendario de resultados. Las fechas son días
 * de Nueva York que nunca pasan por una zona horaria: aquí no hay `Date` salvo para convertir un
 * instante en su día UTC y para pedirle a Finnhub un rango.
 */

/** Rango de días, ambos incluidos. */
export interface DayRange {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Día UTC (`YYYY-MM-DD`) de un instante. */
export function utcDay(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/** Medianoche UTC de un día: lo que se le pasa al cliente de Finnhub, que usa el día UTC de cada extremo. */
export function dayToDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Días que abarca un rango, contando el primero y el último. */
export function dayCount(range: DayRange): number {
  return Math.round((dayToDate(range.to).getTime() - dayToDate(range.from).getTime()) / DAY_MS) + 1;
}

/** La ventana que se descarga: de hoy − 21 días a hoy + 91 días. */
export function calendarWindow(today: string): DayRange {
  return {
    from: addCalendarDays(today, -EARNINGS_CALENDAR_PAST_DAYS),
    to: addCalendarDays(today, EARNINGS_CALENDAR_FUTURE_DAYS),
  };
}

/** Primer día que se conserva: lo anterior lo borra la retención y el rango cubierto no baja de aquí. */
export function retentionFloor(today: string): string {
  return addCalendarDays(today, -EARNINGS_CALENDAR_RETENTION_DAYS);
}

/** Parte un rango en trozos de `chunkDays` días (el último puede ser más corto), en orden. */
export function splitIntoChunks(range: DayRange, chunkDays: number): DayRange[] {
  const chunks: DayRange[] = [];
  for (let from = range.from; from <= range.to; from = addCalendarDays(from, chunkDays)) {
    const end = addCalendarDays(from, chunkDays - 1);
    chunks.push({ from, to: end < range.to ? end : range.to });
  }
  return chunks;
}

/** Parte un rango de al menos 2 días en dos mitades contiguas (la primera, la mayor si es impar). */
export function halve(range: DayRange): [DayRange, DayRange] {
  const days = dayCount(range);
  if (days < 2) throw new Error(`No se puede partir un rango de ${days} día`);
  const middle = addCalendarDays(range.from, Math.ceil(days / 2) - 1);
  return [
    { from: range.from, to: middle },
    { from: addCalendarDays(middle, 1), to: range.to },
  ];
}

/** `18 nov` para el log. */
export function shortDay(day: string): string {
  const [, month, date] = day.split('-');
  return `${Number(date)} ${MONTHS[Number(month) - 1]}`;
}
