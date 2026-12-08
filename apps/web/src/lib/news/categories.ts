import type { NewsArticleCategory, NewsFeedCategory } from '@invertir/shared';

/** Un filtro de la página de noticias: lo que se ve, el valor de `?categoria=` y la categoría de la API. */
export interface NewsFilter {
  /** Valor de `?categoria=` en la URL. */
  slug: 'generales' | 'cripto' | 'divisas' | 'fusiones';
  /** Texto del enlace del filtro. */
  label: string;
  /** Cómo se nombra tras "noticias" cuando no hay ninguna: "No hay noticias {empty} en los últimos 30 días." */
  empty: string;
  /** Categoría que se pide a `GET /news`. */
  category: NewsFeedCategory;
}

/** Filtros de /noticias, tras "Todas" (que no lleva `?categoria=`). */
export const NEWS_FILTERS: readonly NewsFilter[] = [
  // `general` no es "mercados": Reuters mezcla ahí economía, política y sucesos y Finnhub no da forma
  // de separarlos.
  { slug: 'generales', label: 'Generales', empty: 'generales', category: 'general' },
  { slug: 'cripto', label: 'Cripto', empty: 'de cripto', category: 'crypto' },
  { slug: 'divisas', label: 'Divisas', empty: 'de divisas', category: 'forex' },
  { slug: 'fusiones', label: 'Fusiones', empty: 'de fusiones', category: 'merger' },
];

/** Ruta de las noticias generales de una categoría (sin categoría, las de todas). */
export function newsHref(category?: NewsFeedCategory): string {
  const filter = NEWS_FILTERS.find((item) => item.category === category);
  return filter ? `/noticias?categoria=${filter.slug}` : '/noticias';
}

/**
 * La categoría que pide `?categoria=` en la URL. Un valor desconocido (o repetido, o vacío) equivale
 * a "Todas": devuelve `undefined`.
 */
export function parseNewsCategory(
  raw: string | string[] | undefined,
): NewsFeedCategory | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return NEWS_FILTERS.find((filter) => filter.slug === value)?.category;
}

/** Etiqueta de la categoría con la que se guardó una noticia (la que se ve en "Todas"). */
export const CATEGORY_LABELS: Readonly<Record<NewsArticleCategory, string>> = {
  general: 'Generales',
  crypto: 'Cripto',
  forex: 'Divisas',
  merger: 'Fusiones',
  company: 'Empresa',
};

/** Cómo se nombra cada categoría general dentro de una frase ("noticias de …"). */
export const CATEGORY_TOPICS: Readonly<Record<NewsFeedCategory, string>> = {
  general: 'actualidad general',
  crypto: 'criptomonedas en general',
  forex: 'divisas',
  merger: 'fusiones y adquisiciones',
};
