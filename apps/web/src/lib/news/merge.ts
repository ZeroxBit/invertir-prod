import type { NewsItem } from '@invertir/shared';

/** Las noticias cargadas de una lista y el cursor para pedir las siguientes. */
export interface NewsWindow {
  /** De la más reciente a la más antigua. */
  items: NewsItem[];
  /** Cursor de la página siguiente, o `null` si ya no hay más. */
  nextCursor: string | null;
}

function timeOf(item: NewsItem): number {
  const time = Date.parse(item.publishedAt);
  return Number.isNaN(time) ? 0 : time;
}

/** Orden de la API: la más reciente primero y, con la misma hora, la de mayor `id`. */
export function compareNews(a: NewsItem, b: NewsItem): number {
  return timeOf(b) - timeOf(a) || b.id - a.id;
}

/** Quita las repetidas (por `id`); se queda con la primera de cada una. */
function dedupe(items: readonly NewsItem[]): NewsItem[] {
  const seen = new Set<number>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/** La noticia más antigua (la última en el orden de la API), o `undefined` si no hay ninguna. */
function oldest(items: readonly NewsItem[]): NewsItem | undefined {
  return items.reduce<NewsItem | undefined>(
    (last, item) => (last === undefined || compareNews(last, item) < 0 ? item : last),
    undefined,
  );
}

/**
 * Añade una página más antigua (la de "Cargar más") a lo que ya hay: sin repetir ninguna (por
 * `id`) y manteniendo el orden. El cursor pasa a ser el de la página nueva.
 */
export function appendPage(current: NewsWindow, page: NewsWindow): NewsWindow {
  const known = new Set(current.items.map((item) => item.id));
  const added = dedupe(page.items).filter((item) => !known.has(item.id));
  return {
    items: [...current.items, ...added].sort(compareNews),
    nextCursor: page.nextCursor,
  };
}

/**
 * Funde una primera página recién pedida con lo que ya hay cargado (sondeo y refresco periódico):
 *
 * - Sin nada cargado, la página nueva es la lista.
 * - Una página vacía no borra nada.
 * - Si comparte alguna noticia con lo cargado, se unen por `id` (la nueva manda) y se mantiene el
 *   orden. El cursor es el de quien llega más atrás: así no se pierde lo cargado con "Cargar más".
 * - Si no comparte ninguna y tiene `nextCursor`, entre la página y lo cargado hay un hueco
 *   (entraron más noticias de las que caben en una página): se sustituye todo por la página nueva
 *   y su cursor, para no enseñar una lista con un salto.
 */
export function mergeFirstPage(current: NewsWindow, page: NewsWindow): NewsWindow {
  if (current.items.length === 0) {
    return { items: dedupe(page.items), nextCursor: page.nextCursor };
  }
  if (page.items.length === 0) return current;

  const known = new Set(current.items.map((item) => item.id));
  const shares = page.items.some((item) => known.has(item.id));
  if (!shares && page.nextCursor !== null) {
    return { items: dedupe(page.items), nextCursor: page.nextCursor };
  }

  const byId = new Map<number, NewsItem>();
  for (const item of current.items) byId.set(item.id, item);
  for (const item of page.items) byId.set(item.id, item);

  const pageLast = oldest(page.items);
  const currentLast = oldest(current.items);
  const pageReachesFurther =
    pageLast !== undefined && currentLast !== undefined && compareNews(pageLast, currentLast) >= 0;
  return {
    items: [...byId.values()].sort(compareNews),
    nextCursor: pageReachesFurther ? page.nextCursor : current.nextCursor,
  };
}
