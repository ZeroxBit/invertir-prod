import type { NewsItem } from '@invertir/shared';
import { LOCALE, toDate } from '@/lib/format';

/** Las noticias de un día (en la zona horaria indicada). */
export interface NewsDayGroup {
  /** Día como `AAAA-MM-DD` en esa zona; `sin-fecha` si la fecha de la noticia no se puede leer. */
  key: string;
  /** "Hoy", "Ayer" o "viernes 4 de diciembre". */
  label: string;
  items: NewsItem[];
}

export interface GroupByDayOptions {
  /** Zona horaria IANA con la que se decide a qué día pertenece cada noticia. */
  timeZone: string;
  /**
   * El instante actual, para "Hoy" y "Ayer" (y el año de las fechas de otro año). Sin él, todas las
   * fechas llevan su nombre completo: es lo que se pinta en el servidor, que no sabe qué día es
   * para quien lo lee.
   */
  now: Date | null;
}

const NO_DATE_KEY = 'sin-fecha';

/** Componentes numéricos de un instante en una zona: el día `AAAA-MM-DD` que le corresponde. */
export function dayKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** El día anterior a uno `AAAA-MM-DD` (calendario, sin horas: no le afectan los cambios de hora). */
function previousDay(key: string): string {
  const [year = 0, month = 1, day = 1] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

/** `viernes 4 de diciembre` (con el año si no es el actual: `jueves 25 de diciembre de 2025`). */
function longDate(key: string, currentYear: number | null): string {
  const [year = 0, month = 1, day = 1] = key.split('-').map(Number);
  // El mediodía UTC de ese día de calendario: en UTC no hay desfase que cambie el día.
  const parts = new Intl.DateTimeFormat(LOCALE, {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).formatToParts(new Date(Date.UTC(year, month - 1, day, 12)));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  const text = `${part('weekday')} ${part('day')} de ${part('month')}`;
  return currentYear !== null && year !== currentYear ? `${text} de ${year}` : text;
}

/** Título del grupo de un día. */
export function dayLabel(key: string, { timeZone, now }: GroupByDayOptions): string {
  if (key === NO_DATE_KEY) return 'Sin fecha';
  if (now === null) return longDate(key, null);
  const today = dayKey(now, timeZone);
  if (key === today) return 'Hoy';
  if (key === previousDay(today)) return 'Ayer';
  return longDate(key, Number(today.slice(0, 4)));
}

/**
 * Agrupa las noticias por día en la zona horaria indicada, conservando el orden (de la más
 * reciente a la más antigua). Un día es el de la zona de quien lee, no el de UTC: una noticia de las
 * 23:30 en Lima ya es del día siguiente en UTC.
 */
export function groupNewsByDay(
  items: readonly NewsItem[],
  options: GroupByDayOptions,
): NewsDayGroup[] {
  const groups: NewsDayGroup[] = [];
  const byKey = new Map<string, NewsDayGroup>();
  for (const item of items) {
    const date = toDate(item.publishedAt);
    const key = date ? dayKey(date, options.timeZone) : NO_DATE_KEY;
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: dayLabel(key, options), items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}
