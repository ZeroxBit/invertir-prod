import type {
  CandlesQuery,
  CandlesResponse,
  FavoriteItem,
  FavoritesResponse,
  InstrumentDetail,
  MarketOverview,
  Quote,
  ReorderFavoritesPayload,
  SearchResponse,
  TechnicalAnalysis,
  TechnicalSummaryResponse,
  Timeframe,
} from '@invertir/shared';
import { fetchJson, type ApiRequestOptions } from './client';

/** Opciones de {@link searchInstruments}. */
export interface SearchOptions extends ApiRequestOptions {
  /** Número máximo de resultados (la API admite de 1 a 50). */
  limit?: number;
}

/** Ruta de un instrumento. El símbolo se codifica: `EUR/USD` → `EUR%2FUSD`. */
function instrumentPath(symbol: string): string {
  return `/instruments/${encodeURIComponent(symbol)}`;
}

/** `GET /instruments/search?q=&limit=`: busca por símbolo o nombre. */
export function searchInstruments(q: string, options: SearchOptions = {}): Promise<SearchResponse> {
  const { limit, ...request } = options;
  return fetchJson<SearchResponse>('/instruments/search', { ...request, query: { q, limit } });
}

/** `GET /instruments/:symbol`: el instrumento con su última cotización, `tracked` y `stats`. */
export function getInstrument(
  symbol: string,
  options: ApiRequestOptions = {},
): Promise<InstrumentDetail> {
  return fetchJson<InstrumentDetail>(instrumentPath(symbol), options);
}

/** `GET /instruments/:symbol/quote`: lanza `ApiError` con estado 404 si no hay cotización. */
export function getQuote(symbol: string, options: ApiRequestOptions = {}): Promise<Quote> {
  return fetchJson<Quote>(`${instrumentPath(symbol)}/quote`, options);
}

/** `GET /instruments/:symbol/candles?interval=&from=&to=&limit=`: velas de la más antigua a la más reciente. */
export function getCandles(
  symbol: string,
  query: CandlesQuery,
  options: ApiRequestOptions = {},
): Promise<CandlesResponse> {
  const { interval, from, to, limit } = query;
  return fetchJson<CandlesResponse>(`${instrumentPath(symbol)}/candles`, {
    ...options,
    query: { interval, from, to, limit },
  });
}

/** `GET /markets/overview`: secciones y movers de la portada de mercados. */
export function getMarketOverview(options: ApiRequestOptions = {}): Promise<MarketOverview> {
  return fetchJson<MarketOverview>('/markets/overview', options);
}

/**
 * `GET /instruments/:symbol/technical?interval=`: análisis técnico de una temporalidad (medias
 * móviles, osciladores, pivotes y resumen de señales). Sin `interval` la API usa `1d`. Con
 * `available: false` no hay velas con las que calcular. Responde 400 si se pide una temporalidad
 * intradía de un instrumento que solo tiene velas diarias y 404 si el instrumento no existe.
 */
export function getTechnical(
  symbol: string,
  interval?: Timeframe,
  options: ApiRequestOptions = {},
): Promise<TechnicalAnalysis> {
  return fetchJson<TechnicalAnalysis>(`${instrumentPath(symbol)}/technical`, {
    ...options,
    query: { interval },
  });
}

/** `GET /instruments/:symbol/technical/summary`: la señal global de cada temporalidad. */
export function getTechnicalSummary(
  symbol: string,
  options: ApiRequestOptions = {},
): Promise<TechnicalSummaryResponse> {
  return fetchJson<TechnicalSummaryResponse>(
    `${instrumentPath(symbol)}/technical/summary`,
    options,
  );
}

/** `GET /favorites`: los favoritos en el orden de la portada, con cotización y sparkline. */
export function getFavorites(options: ApiRequestOptions = {}): Promise<FavoritesResponse> {
  return fetchJson<FavoritesResponse>('/favorites', options);
}

/**
 * `PUT /favorites/:symbol`: marca un favorito (201 si se añade, 200 si ya estaba) y devuelve su
 * `FavoriteItem`. Responde 400 si el instrumento no es favoritable (solo acciones y ETF), 404 si no
 * existe y 409 al llegar al máximo, con un mensaje en español en el cuerpo del error.
 */
export function addFavorite(
  symbol: string,
  options: ApiRequestOptions = {},
): Promise<FavoriteItem> {
  return fetchJson<FavoriteItem>(`/favorites/${encodeURIComponent(symbol)}`, {
    ...options,
    method: 'PUT',
  });
}

/** `DELETE /favorites/:symbol`: quita un favorito (204, sin cuerpo). */
export function removeFavorite(symbol: string, options: ApiRequestOptions = {}): Promise<void> {
  return fetchJson<void>(`/favorites/${encodeURIComponent(symbol)}`, {
    ...options,
    method: 'DELETE',
  });
}

/**
 * `PUT /favorites/order`: reordena los favoritos. `symbols` debe ser una permutación de todos los
 * favoritos actuales (si no, 400). Devuelve la lista ya reordenada.
 */
export function reorderFavorites(
  symbols: string[],
  options: ApiRequestOptions = {},
): Promise<FavoritesResponse> {
  const payload: ReorderFavoritesPayload = { symbols };
  return fetchJson<FavoritesResponse>('/favorites/order', {
    ...options,
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}
