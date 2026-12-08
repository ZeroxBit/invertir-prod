import { NEWS_EMPTY_RETRY_MS } from '../constants';

/** Espera `ms` milisegundos. */
export const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Pide una lista de noticias y, si llega vacía, espera {@link NEWS_EMPTY_RETRY_MS} y pregunta UNA vez
 * más: Finnhub a veces responde 200 con una lista vacía de forma pasajera y a los pocos segundos
 * vuelve a dar las noticias. Si sigue vacía, se acepta como la respuesta. Un error de cualquiera de
 * las dos peticiones se propaga.
 */
export async function fetchWithEmptyRetry<T>(
  fetch: () => Promise<T[]>,
  sleep: (ms: number) => Promise<void> = realSleep,
): Promise<T[]> {
  const first = await fetch();
  if (first.length > 0) return first;
  await sleep(NEWS_EMPTY_RETRY_MS);
  return fetch();
}
