import type { InstrumentNewsResponse, NewsItem, NewsLoadState } from '@invertir/shared';
import type { NewsPage } from './types';

/** Una noticia de prueba; cada campo se puede cambiar. */
export function makeNews(id: number, overrides: Partial<NewsItem> = {}): NewsItem {
  return {
    id,
    headline: `Headline ${id}`,
    summary: `Summary of the story ${id}.`,
    source: 'Reuters',
    url: `https://example.com/news/${id}`,
    // Una noticia por minuto: un id mayor es más reciente.
    publishedAt: new Date(Date.UTC(2026, 11, 7, 12, 0, 0) + id * 60_000).toISOString(),
    category: 'general',
    ...overrides,
  };
}

/** Estado de descarga de prueba: con noticias y sin descarga en marcha. */
export function makeLoadState(overrides: Partial<NewsLoadState> = {}): NewsLoadState {
  return {
    status: 'ready',
    message: null,
    updatedAt: '2026-12-07T12:30:00.000Z',
    refreshing: false,
    ...overrides,
  };
}

/** Noticias con esos `id`, de la más reciente a la más antigua (como las da la API). */
export function newsWithIds(...ids: number[]): NewsItem[] {
  return [...ids].sort((a, b) => b - a).map((id) => makeNews(id));
}

/** Una página de noticias de prueba. */
export function makePage(
  ids: number[],
  {
    nextCursor = null,
    state,
    scope,
  }: Partial<Pick<NewsPage, 'nextCursor' | 'state' | 'scope'>> = {},
): NewsPage {
  return {
    items: newsWithIds(...ids),
    nextCursor,
    state: state ?? makeLoadState(),
    ...(scope ? { scope } : {}),
  };
}

/** La respuesta de `GET /instruments/:symbol/news` con esas noticias (por defecto, las del propio valor). */
export function makeInstrumentPage(
  symbol: string,
  ids: number[],
  options: Parameters<typeof makePage>[1] = {},
): InstrumentNewsResponse {
  const page = makePage(ids, { scope: { kind: 'company', symbol }, ...options });
  return { symbol, ...page, scope: page.scope ?? { kind: 'company', symbol } };
}
