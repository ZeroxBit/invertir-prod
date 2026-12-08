import type { InstrumentNewsScope, NewsLoadState } from '@invertir/shared';
import type { NewsWindow } from './merge';

/** Una página de noticias, de las generales (`NewsResponse`) o de las de un instrumento. */
export interface NewsPage extends NewsWindow {
  /** Estado de la descarga. */
  state: NewsLoadState;
  /** Qué noticias son (solo en las de un instrumento). */
  scope?: InstrumentNewsScope;
}

/** Pide una página (la primera si no hay cursor). Debe respetar la señal: se cancela al cambiar de lista. */
export type FetchNewsPage = (cursor: string | undefined, signal: AbortSignal) => Promise<NewsPage>;

/**
 * Comprueba que una respuesta tiene la forma de una página de noticias (una lista y un estado). Una
 * respuesta de otra cosa (un proxy, una versión distinta de la API) no debe llegar a la pantalla.
 */
export function isNewsPage(value: unknown): value is NewsPage {
  if (typeof value !== 'object' || value === null) return false;
  const { items, state } = value as { items?: unknown; state?: unknown };
  return Array.isArray(items) && typeof state === 'object' && state !== null;
}
