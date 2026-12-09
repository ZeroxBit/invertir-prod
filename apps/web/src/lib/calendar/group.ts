import {
  EARNINGS_HOURS,
  compareEarningsItems,
  type EarningsCalendarItem,
  type EarningsHour,
} from '@invertir/shared';

/** Empresas que se enseñan de cada día antes de pulsar "Ver las N restantes". */
export const DAY_FEATURED = 20;

/** Las empresas de un día que presentan en el mismo momento de la sesión. */
export interface SessionGroup {
  /** Momento de la sesión, o `null` si no está confirmado. */
  hour: EarningsHour | null;
  items: EarningsCalendarItem[];
}

/** Las empresas de un día de calendario. */
export interface DayGroup {
  /** El día, en formato `YYYY-MM-DD`. */
  date: string;
  /** Todas las empresas del día. */
  total: number;
  /** Todos los grupos de momento, en orden de sesión (antes de la apertura… sin hora al final). */
  sessions: SessionGroup[];
  /** Solo los grupos con las {@link DAY_FEATURED} empresas más grandes del día (por ingresos estimados). */
  featured: SessionGroup[];
  /** Cuántas empresas quedan fuera de `featured`. */
  rest: number;
}

const SESSION_ORDER: readonly (EarningsHour | null)[] = [...EARNINGS_HOURS, null];

/** Reparte las empresas de un día por momento de la sesión, sin crear grupos vacíos. */
function bySession(
  items: readonly EarningsCalendarItem[],
  keep?: ReadonlySet<EarningsCalendarItem>,
): SessionGroup[] {
  const groups = new Map<EarningsHour | null, EarningsCalendarItem[]>();
  for (const item of items) {
    if (keep && !keep.has(item)) continue;
    const list = groups.get(item.hour);
    if (list) list.push(item);
    else groups.set(item.hour, [item]);
  }
  return SESSION_ORDER.flatMap((hour) => {
    const list = groups.get(hour);
    return list ? [{ hour, items: list }] : [];
  });
}

/** Las `count` empresas con más ingresos estimados (las que no tienen estimación, al final; a igualdad, el orden de entrada). */
function largest(items: readonly EarningsCalendarItem[], count: number): Set<EarningsCalendarItem> {
  const revenue = (item: EarningsCalendarItem) =>
    item.revenueEstimate !== null && Number.isFinite(item.revenueEstimate)
      ? item.revenueEstimate
      : -Infinity;
  const ranked = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => revenue(b.item) - revenue(a.item) || a.index - b.index);
  return new Set(ranked.slice(0, count).map((entry) => entry.item));
}

/**
 * Agrupa las empresas por día y, dentro de cada día, por momento de la sesión. Los días salen en
 * orden y solo los que tienen empresas; dentro de cada grupo, el orden del calendario (más ingresos
 * estimados primero). No hace falta que la entrada venga ordenada.
 */
export function groupByDay(
  items: readonly EarningsCalendarItem[],
  featuredCount = DAY_FEATURED,
): DayGroup[] {
  const sorted = [...items].sort(compareEarningsItems);
  const days = new Map<string, EarningsCalendarItem[]>();
  for (const item of sorted) {
    const list = days.get(item.date);
    if (list) list.push(item);
    else days.set(item.date, [item]);
  }

  return [...days].map(([date, dayItems]) => {
    const featured = largest(dayItems, featuredCount);
    return {
      date,
      total: dayItems.length,
      sessions: bySession(dayItems),
      featured: bySession(dayItems, featured),
      rest: dayItems.length - featured.size,
    };
  });
}
