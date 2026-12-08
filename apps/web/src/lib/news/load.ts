import type { InstrumentNewsResponse, NewsQuery, NewsResponse } from '@invertir/shared';
import { getInstrumentNews, getNews, type InstrumentNewsQuery } from '@/lib/api';
import { isNewsPage } from './types';

/** Tiempo de espera de la API para las noticias del servidor: con la API colgada se ve antes el error. */
const NEWS_TIMEOUT_MS = 5_000;

/**
 * La primera página de noticias generales para pintarla en el servidor, o `null` si no se pudo
 * pedir (API caída, lenta o con una respuesta que no es una página). NUNCA lanza: las noticias son un
 * añadido y no deben romper ni retrasar la página que las muestra; el navegador vuelve a intentarlo.
 */
export async function loadMarketNews(
  query: NewsQuery,
  timeoutMs = NEWS_TIMEOUT_MS,
): Promise<NewsResponse | null> {
  try {
    const response = await getNews(query, { cache: 'no-store', timeoutMs });
    return isNewsPage(response) ? response : null;
  } catch {
    return null;
  }
}

/** Lo mismo con las noticias de la ficha de un instrumento (`getInstrumentNews`); nunca lanza. */
export async function loadInstrumentNews(
  symbol: string,
  query: InstrumentNewsQuery,
  timeoutMs = NEWS_TIMEOUT_MS,
): Promise<InstrumentNewsResponse | null> {
  try {
    const response = await getInstrumentNews(symbol, query, { cache: 'no-store', timeoutMs });
    return isNewsPage(response) ? response : null;
  } catch {
    return null;
  }
}
