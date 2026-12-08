import type { InstrumentNewsResponse, NewsResponse } from '@invertir/shared';
import { instrumentHref } from '@/lib/links';
import { HOME_HEADLINES, SUMMARY_HEADLINES } from '@/lib/news/constants';
import { loadInstrumentNews, loadMarketNews } from '@/lib/news/load';
import { NewsHeadlines } from './news-headlines';

/** Tiempo máximo de espera de la API para los bloques de titulares (no deben retrasar la página). */
const BLOCK_TIMEOUT_MS = 4_000;

/** Pide los titulares de la portada (las de la categoría general). Nunca lanza: devuelve `null` si falla. */
export function requestHomeNews(): Promise<NewsResponse | null> {
  return loadMarketNews({ category: 'general', limit: HOME_HEADLINES }, BLOCK_TIMEOUT_MS);
}

/** Pide los titulares del resumen de la ficha. Nunca lanza: devuelve `null` si falla. */
export function requestSummaryNews(symbol: string): Promise<InstrumentNewsResponse | null> {
  return loadInstrumentNews(symbol, { limit: SUMMARY_HEADLINES }, BLOCK_TIMEOUT_MS);
}

/**
 * Bloque "Noticias" de la portada: 6 titulares de la categoría general en dos columnas. Es un componente de
 * servidor asíncrono para ir dentro de `<Suspense>`: espera una petición que ya se hizo a la vez que
 * la de la portada, así que no la retrasa, y si falló (o no hay noticias ni nada en marcha) no pinta
 * nada.
 */
export async function MarketNewsBlock({ request }: { request: Promise<NewsResponse | null> }) {
  const initial = await request;
  if (!initial) return null;
  return (
    <NewsHeadlines
      id="portada-noticias"
      title="Noticias"
      href="/noticias"
      source={{ kind: 'market', category: 'general' }}
      initial={initial}
      limit={HOME_HEADLINES}
      twoColumns
    />
  );
}

/**
 * Bloque "Noticias recientes" del resumen de una ficha: 4 titulares sin resumen y el enlace a la
 * pestaña Noticias. Mismo comportamiento que {@link MarketNewsBlock}.
 */
export async function InstrumentNewsBlock({
  symbol,
  request,
  className,
}: {
  symbol: string;
  request: Promise<InstrumentNewsResponse | null>;
  className?: string;
}) {
  const initial = await request;
  if (!initial) return null;
  return (
    <NewsHeadlines
      id="resumen-noticias"
      title="Noticias recientes"
      href={instrumentHref(symbol, 'noticias')}
      source={{ kind: 'instrument', symbol }}
      initial={initial}
      limit={SUMMARY_HEADLINES}
      className={className}
    />
  );
}
