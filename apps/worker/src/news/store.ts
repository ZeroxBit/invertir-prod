import type { FinnhubNewsArticle } from '@invertir/fundamentals';
import type { InstrumentType, NewsFeedCategory, NewsStatus } from '@invertir/shared';

/** Instrumento de la BD. */
export interface InstrumentRef {
  id: number;
  symbol: string;
  type: InstrumentType;
  isActive: boolean;
}

/** Fila de `news_status`: el estado de la descarga de las noticias de un valor. */
export interface NewsStatusRow {
  status: NewsStatus;
  message: string | null;
  /** Cuándo pidió la API la última descarga; nulo si no hay solicitud pendiente. */
  requestedAt: Date | null;
  fetchedAt: Date | null;
  updatedAt: Date;
}

/** Fila de `news_feeds`: el estado de la descarga de una categoría general. */
export interface NewsFeedRow {
  category: NewsFeedCategory;
  status: NewsStatus;
  message: string | null;
  fetchedAt: Date | null;
  updatedAt: Date;
}

/**
 * Hay una solicitud pendiente cuando `requested_at` no es nulo. Es la regla que comparten la API y el
 * worker: la API lo escribe al pedir la descarga y el worker lo pone a nulo al terminar.
 */
export function isPending(row: Pick<NewsStatusRow, 'requestedAt'> | undefined): boolean {
  return row?.requestedAt != null;
}

/** Lo que se guardó de un lote de noticias. */
export interface SaveResult {
  /** Noticias nuevas. */
  inserted: number;
  /** Noticias que ya estaban como `company` y pasaron a una categoría general. */
  promoted: number;
  /** Noticias que la propia BD descartó por incumplir sus reglas (no debería pasar tras validar). */
  rejected: number;
}

/** Cómo se cierra una descarga que no trajo datos. */
export interface FailedClose {
  status: 'unavailable' | 'error';
  message: string;
  now: Date;
}

/**
 * Acceso a las tablas de noticias. La BD es la fuente de verdad; Redis solo avisa.
 *
 * Toda escritura del estado de un valor que cierra una descarga (`saveCompanyNews`, `closeCompany`)
 * pone `requested_at` a nulo SOLO si no es posterior al inicio de la descarga (`startedAt`): una
 * solicitud que llegó mientras se descargaba se queda pendiente para otra pasada.
 */
export interface NewsStore {
  findInstrument(symbol: string): Promise<InstrumentRef | undefined>;
  getStatus(instrumentId: number): Promise<NewsStatusRow | undefined>;
  /**
   * `status = loading` (crea la fila si falta), salvo que ya esté en `ready`: entonces sigue en
   * `ready` mientras se refresca y la API sigue sirviendo lo guardado.
   */
  markLoading(instrumentId: number, now: Date): Promise<void>;
  /**
   * Guarda en UNA transacción las noticias de un valor (por lotes), las enlaza con él (también las que
   * ya existían por otro valor) y deja `ready`, `message = null` y `fetched_at = now`. Una lista vacía
   * también es `ready`, y nunca borra nada.
   */
  saveCompanyNews(input: {
    instrumentId: number;
    articles: readonly FinnhubNewsArticle[];
    startedAt: Date;
    now: Date;
  }): Promise<SaveResult>;
  /** Cierra la descarga de un valor sin datos (`unavailable` o `error`), conservando `fetched_at`. */
  closeCompany(instrumentId: number, close: FailedClose & { startedAt: Date }): Promise<void>;
  /** Símbolos de los valores activos con una solicitud pendiente. */
  listPending(): Promise<string[]>;
  /** Símbolos de los valores activos con `status = loading` desde `olderThan` o antes. */
  listStuckLoading(olderThan: Date): Promise<string[]>;

  /** Las filas que hay de `news_feeds`. */
  listFeeds(): Promise<NewsFeedRow[]>;
  /** `status = loading` en una categoría general (crea la fila si falta), salvo que esté en `ready`. */
  markFeedLoading(category: NewsFeedCategory, now: Date): Promise<void>;
  /**
   * Guarda en UNA transacción las noticias de una categoría general y deja la categoría en `ready`,
   * con `fetched_at = now`. Una noticia que estaba como `company` pasa a esta categoría.
   */
  saveFeedNews(input: {
    category: NewsFeedCategory;
    articles: readonly FinnhubNewsArticle[];
    now: Date;
  }): Promise<SaveResult>;
  /** Cierra la descarga de una categoría sin datos, conservando su `fetched_at`. */
  closeFeed(category: NewsFeedCategory, close: FailedClose): Promise<void>;
  /** Borra las noticias publicadas antes de `cutoff` (sus enlaces caen en cascada). Devuelve cuántas. */
  deleteOlderThan(cutoff: Date): Promise<number>;

  /** Sin clave de Finnhub: las categorías generales quedan `unavailable` con `message`. */
  markFeedsUnavailable(message: string, now: Date): Promise<void>;
  /**
   * Con clave: lo que quedó `unavailable` con exactamente `message` (y solo eso), en las categorías y
   * en los valores, vuelve a `pending`. Devuelve cuántas categorías y cuántos valores.
   */
  restoreUnavailable(message: string, now: Date): Promise<{ feeds: number; instruments: number }>;
}
