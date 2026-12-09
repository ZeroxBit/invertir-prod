import type { Instrument } from './market';
import { normalizeSymbol } from './symbols';

/**
 * Contratos de las noticias (Fase 6A). Las da Finnhub y el worker las guarda ya limpias en la BD
 * (sin HTML ni entidades, sin el sufijo del medio): solo titular, medio, hora, un resumen corto y el
 * enlace al original. Nunca el artículo completo ni imágenes. Los textos están en inglés.
 *
 * Hay dos tipos de noticias:
 * - las GENERALES, que el worker descarga cada {@link NEWS_FEED_INTERVAL_MINUTES} minutos en cuatro
 *   categorías ({@link NEWS_FEED_CATEGORIES});
 * - las de un VALOR (categoría `company`), que se piden al abrir su ficha si los datos tienen más de
 *   {@link NEWS_STALE_MINUTES} minutos (ver {@link NEWS_REQUEST_CHANNEL}). Qué noticias ve cada
 *   instrumento lo decide {@link newsScopeFor}.
 *
 * La BD es la fuente de verdad: Redis solo avisa al worker.
 */

/**
 * Categorías generales de Finnhub (`GET /news?category=`), que el worker descarga periódicamente.
 * Son las que muestra `GET /news`.
 */
export const NEWS_FEED_CATEGORIES = ['general', 'crypto', 'forex', 'merger'] as const;

/** Categoría general de noticias: general, cripto, divisas o fusiones y adquisiciones. */
export type NewsFeedCategory = (typeof NEWS_FEED_CATEGORIES)[number];

/**
 * Categorías de una noticia guardada: las generales y `company` (las de un valor concreto, que
 * `GET /news` nunca muestra). Coincide con el enum `news_category` de la BD.
 */
export const NEWS_ARTICLE_CATEGORIES = [...NEWS_FEED_CATEGORIES, 'company'] as const;

/** Categoría de una noticia guardada. */
export type NewsArticleCategory = (typeof NEWS_ARTICLE_CATEGORIES)[number];

/**
 * Estados de la descarga de noticias (coinciden con el enum `news_state` de la BD):
 * - `pending`: todavía no se ha pedido la descarga.
 * - `loading`: el worker las está descargando.
 * - `ready`: hay datos.
 * - `unavailable`: no se pueden descargar (por ejemplo, falta la clave de Finnhub o la fuente no
 *   tiene noticias de ese valor); el motivo va en `message`.
 * - `error`: la descarga falló; se reintenta.
 */
export const NEWS_STATUSES = ['pending', 'loading', 'ready', 'unavailable', 'error'] as const;

/** Estado de la descarga de noticias. */
export type NewsStatus = (typeof NEWS_STATUSES)[number];

/** Cada cuántos minutos el worker descarga las cuatro categorías generales. */
export const NEWS_FEED_INTERVAL_MINUTES = 10;

/** Minutos tras los cuales las noticias de un valor se consideran viejas y se piden de nuevo. */
export const NEWS_STALE_MINUTES = 15;

/** Días que se conserva una noticia; las más viejas las borra el worker. */
export const NEWS_RETENTION_DAYS = 30;

/** Longitud máxima del resumen de una noticia, en caracteres. */
export const NEWS_SUMMARY_MAX_LENGTH = 280;

/** Número de noticias por página si no se indica `limit`. */
export const NEWS_DEFAULT_LIMIT = 20;

/** Número máximo de noticias por página (`limit`). */
export const NEWS_MAX_LIMIT = 50;

/** Una noticia, tal como la devuelve la API. */
export interface NewsItem {
  /** Identificador de la noticia en la plataforma (no el de Finnhub). */
  id: number;
  /** Titular, ya limpio. */
  headline: string;
  /** Resumen corto (de hasta {@link NEWS_SUMMARY_MAX_LENGTH} caracteres), o `null` si no hay. */
  summary: string | null;
  /** Medio que la publicó (por ejemplo, `Reuters`). */
  source: string;
  /** Enlace al original. */
  url: string;
  /** Momento de la publicación, en formato ISO 8601. */
  publishedAt: string;
  /** Categoría con la que se guardó. */
  category: NewsArticleCategory;
}

/** Estado de la descarga de las noticias que muestra una respuesta. */
export interface NewsLoadState {
  /** Estado de la descarga. */
  status: NewsStatus;
  /** Motivo legible cuando el estado es `unavailable` o `error`; `null` en el resto. */
  message: string | null;
  /** Última descarga correcta, en formato ISO 8601, o `null` si todavía no hay ninguna. */
  updatedAt: string | null;
  /**
   * `true` si hay una descarga pedida y sin terminar: la web puede volver a preguntar en unos
   * segundos para ver las noticias nuevas, aunque el estado ya sea `ready` y haya noticias.
   */
  refreshing: boolean;
}

/** Parámetros de consulta de `GET /news`. */
export interface NewsQuery {
  /** Solo las noticias de esta categoría. Sin ella, las de las cuatro categorías generales. */
  category?: NewsFeedCategory;
  /** Cursor opaco de la página siguiente (el `nextCursor` de la respuesta anterior). */
  cursor?: string;
  /** Noticias por página: por defecto {@link NEWS_DEFAULT_LIMIT}, como máximo {@link NEWS_MAX_LIMIT}. */
  limit?: number;
}

/**
 * Respuesta de `GET /news`: una página de noticias generales, de la más reciente a la más antigua.
 * Sin `category` incluye las cuatro categorías generales, nunca las de empresa.
 */
export interface NewsResponse {
  /** Noticias de la página, de la más reciente a la más antigua. */
  items: NewsItem[];
  /** Cursor opaco para pedir la página siguiente, o `null` si no hay más. */
  nextCursor: string | null;
  /** Estado de la descarga de las noticias generales. */
  state: NewsLoadState;
}

/**
 * Qué noticias muestra la ficha de un instrumento:
 * - `company`: las del propio valor (acciones y ETF de EE.UU.).
 * - `similar`: las de un ETF de EE.UU. con el mismo índice (`sameIndex`) o uno parecido; es el caso
 *   de los ETF irlandeses de Londres y Xetra, de los que Finnhub no tiene noticias. `symbol` es el
 *   ETF de EE.UU. y la ficha debe decirlo.
 * - `categories`: las de unas categorías generales (cripto, divisas, etc.).
 */
export type InstrumentNewsScope =
  | { kind: 'company'; symbol: string }
  | { kind: 'similar'; symbol: string; sameIndex: boolean }
  | { kind: 'categories'; categories: NewsFeedCategory[] };

/** Respuesta de `GET /instruments/:symbol/news`. */
export interface InstrumentNewsResponse {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Qué noticias se muestran. */
  scope: InstrumentNewsScope;
  /** Noticias de la página, de la más reciente a la más antigua. */
  items: NewsItem[];
  /** Cursor opaco para pedir la página siguiente, o `null` si no hay más. */
  nextCursor: string | null;
  /** Estado de la descarga de esas noticias. */
  state: NewsLoadState;
}

/** ETF de EE.UU. cuyas noticias se muestran en lugar de las de un ETF irlandés. */
export interface NewsSimilarEtf {
  /** Símbolo del ETF de EE.UU. del que se descargan las noticias (por ejemplo, `SPY`). */
  readonly symbol: string;
  /** `true` si sigue el mismo índice; `false` si solo es parecido. */
  readonly sameIndex: boolean;
}

/**
 * ETF de EE.UU. con noticias que sustituyen a las de cada ETF irlandés de la lista curada. Finnhub
 * no tiene noticias de los valores de Londres y Xetra (responde 403), así que se muestran las de un
 * ETF de EE.UU. con el mismo índice o uno parecido, y la ficha lo dice. Es de solo lectura.
 *
 * `VWRA.L` sigue el FTSE All-World y `VT`, el FTSE Global All Cap; `EXUS.DE` sigue el MSCI World ex
 * USA y `EFA`, el MSCI EAFE (que además deja fuera Canadá): por eso `sameIndex` es `false` en los dos.
 */
export const NEWS_SIMILAR_ETFS: Readonly<Record<string, NewsSimilarEtf>> = Object.freeze({
  'CSPX.L': Object.freeze({ symbol: 'SPY', sameIndex: true }),
  'VUAA.L': Object.freeze({ symbol: 'SPY', sameIndex: true }),
  'VUSA.L': Object.freeze({ symbol: 'SPY', sameIndex: true }),
  'EQQQ.L': Object.freeze({ symbol: 'QQQ', sameIndex: true }),
  'CNDX.L': Object.freeze({ symbol: 'QQQ', sameIndex: true }),
  'IWDA.L': Object.freeze({ symbol: 'URTH', sameIndex: true }),
  'VWRA.L': Object.freeze({ symbol: 'VT', sameIndex: false }),
  'EXUS.DE': Object.freeze({ symbol: 'EFA', sameIndex: false }),
});

/**
 * Sufijos de bolsas europeas: Londres (`.L`), Xetra (`.DE`), Ámsterdam (`.AS`), París (`.PA`), Milán
 * (`.MI`), Suiza (`.SW`), Madrid (`.MC`), Bruselas (`.BR`), Lisboa (`.LS`) y Viena (`.VI`). Las
 * clases de acciones de EE.UU. (`BRK.B`, `BF.B`) llevan una sola letra distinta y NO cuentan.
 */
const EUROPEAN_SUFFIX_PATTERN = /^[A-Z0-9][A-Z0-9-]*\.(?:L|DE|AS|PA|MI|SW|MC|BR|LS|VI)$/;

/**
 * Indica si un símbolo lleva el sufijo de una bolsa europea (`CSPX.L`, `SAP.DE`, `ASML.AS`). Finnhub
 * no tiene noticias de esos valores. Normaliza el símbolo antes de comprobarlo.
 */
export function hasEuropeanExchangeSuffix(symbol: string): boolean {
  return EUROPEAN_SUFFIX_PATTERN.test(normalizeSymbol(symbol));
}

/**
 * Qué noticias muestra la ficha de un instrumento. En este orden:
 * 1. Si está en {@link NEWS_SIMILAR_ETFS} (ETF irlandés): las de un ETF de EE.UU. parecido (`similar`).
 * 2. Si lleva sufijo de bolsa europea y no está en la tabla ({@link hasEuropeanExchangeSuffix}): solo
 *    las generales, porque Finnhub responde 403 con esos símbolos.
 * 3. Acciones y ETF: las suyas (`company`).
 * 4. Cripto: la categoría `crypto`. Divisas: `forex` y `general`.
 * 5. El resto (índices, materias primas y bonos): `general`.
 *
 * El símbolo se normaliza (mayúsculas y sin espacios). Es una función pura.
 *
 * @example
 * newsScopeFor({ symbol: 'AAPL', type: 'stock' }); // { kind: 'company', symbol: 'AAPL' }
 * newsScopeFor({ symbol: 'cspx.l', type: 'etf' }); // { kind: 'similar', symbol: 'SPY', sameIndex: true }
 * newsScopeFor({ symbol: 'BTC/USD', type: 'crypto' }); // { kind: 'categories', categories: ['crypto'] }
 */
export function newsScopeFor(instrument: Pick<Instrument, 'symbol' | 'type'>): InstrumentNewsScope {
  const symbol = normalizeSymbol(instrument.symbol);

  if (Object.prototype.hasOwnProperty.call(NEWS_SIMILAR_ETFS, symbol)) {
    const similar = NEWS_SIMILAR_ETFS[symbol];
    if (similar) return { kind: 'similar', symbol: similar.symbol, sameIndex: similar.sameIndex };
  }
  if (hasEuropeanExchangeSuffix(symbol)) return { kind: 'categories', categories: ['general'] };

  switch (instrument.type) {
    case 'stock':
    case 'etf':
      return { kind: 'company', symbol };
    case 'crypto':
      return { kind: 'categories', categories: ['crypto'] };
    case 'forex':
      return { kind: 'categories', categories: ['forex', 'general'] };
    default:
      return { kind: 'categories', categories: ['general'] };
  }
}

/**
 * Canal de Redis pub/sub por el que la API pide al worker que descargue las noticias de un valor. El
 * mensaje es un {@link NewsRequest} en JSON. Tiene cola propia, separada de los fundamentales, para no
 * esperar a la SEC.
 */
export const NEWS_REQUEST_CHANNEL = 'news-request';

/** Mensaje que la API publica en {@link NEWS_REQUEST_CHANNEL}. */
export interface NewsRequest {
  /**
   * Símbolo del que se descargan las noticias: el del propio valor o, en un ETF irlandés, el del ETF
   * de EE.UU. parecido (para `CSPX.L`, `SPY`). Es el `symbol` de {@link InstrumentNewsScope}.
   */
  symbol: string;
  /** Momento de la petición, en formato ISO 8601. */
  at: string;
}
