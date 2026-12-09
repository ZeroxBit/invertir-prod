import type {
  CandlesQuery,
  CandlesResponse,
  EarningsCalendarQuery,
  EarningsCalendarResponse,
  EarningsResponse,
  FavoriteItem,
  FavoritesResponse,
  FinancialsResponse,
  FundamentalsOverview,
  InstrumentDetail,
  InstrumentNewsResponse,
  MarketOverview,
  NewsQuery,
  NewsResponse,
  PeriodType,
  Quote,
  RatiosHistoryResponse,
  RecommendationsResponse,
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

/**
 * `GET /instruments/:symbol/fundamentals`: estado de la carga, perfil y ratios de una acción. Es el
 * único endpoint de fundamentales que PIDE la carga desde la SEC (2 a 6 s la primera vez): mientras
 * tanto responde `pending` o `loading`. Las demás cosas que no son acciones dan 400.
 */
export function getFundamentals(
  symbol: string,
  options: ApiRequestOptions = {},
): Promise<FundamentalsOverview> {
  return fetchJson<FundamentalsOverview>(`${instrumentPath(symbol)}/fundamentals`, options);
}

/** Parámetros de {@link getFinancials}. */
export interface FinancialsQuery {
  /** Anual (`annual`, por defecto en la API) o trimestral (`quarter`). */
  period?: PeriodType;
  /** Número de periodos (la API usa 10 anuales o 12 trimestrales si no se indica). */
  limit?: number;
}

/**
 * `GET /instruments/:symbol/financials?period=&limit=`: los tres estados financieros de cada
 * periodo, del más reciente al más antiguo.
 */
export function getFinancials(
  symbol: string,
  query: FinancialsQuery = {},
  options: ApiRequestOptions = {},
): Promise<FinancialsResponse> {
  const { period, limit } = query;
  return fetchJson<FinancialsResponse>(`${instrumentPath(symbol)}/financials`, {
    ...options,
    query: { period, limit },
  });
}

/** `GET /instruments/:symbol/ratios/history?period=`: márgenes, ROE, ROA y deuda por periodo. */
export function getRatiosHistory(
  symbol: string,
  period?: PeriodType,
  options: ApiRequestOptions = {},
): Promise<RatiosHistoryResponse> {
  return fetchJson<RatiosHistoryResponse>(`${instrumentPath(symbol)}/ratios/history`, {
    ...options,
    query: { period },
  });
}

/** `GET /instruments/:symbol/earnings`: próxima fecha de resultados y los últimos trimestres. */
export function getEarnings(
  symbol: string,
  options: ApiRequestOptions = {},
): Promise<EarningsResponse> {
  return fetchJson<EarningsResponse>(`${instrumentPath(symbol)}/earnings`, options);
}

/** `GET /instruments/:symbol/recommendations`: recomendaciones de analistas por mes. */
export function getRecommendations(
  symbol: string,
  options: ApiRequestOptions = {},
): Promise<RecommendationsResponse> {
  return fetchJson<RecommendationsResponse>(`${instrumentPath(symbol)}/recommendations`, options);
}

/** Parámetros de {@link getInstrumentNews}: la categoría la decide el tipo de instrumento. */
export type InstrumentNewsQuery = Omit<NewsQuery, 'category'>;

/**
 * `GET /news?category=&limit=&cursor=`: una página de noticias generales, de la más reciente a la
 * más antigua. Sin `category` salen las cuatro categorías generales. Nunca pide la descarga al
 * worker; `state.refreshing` avisa de que hay una en marcha.
 */
export function getNews(
  query: NewsQuery = {},
  options: ApiRequestOptions = {},
): Promise<NewsResponse> {
  const { category, limit, cursor } = query;
  return fetchJson<NewsResponse>('/news', { ...options, query: { category, limit, cursor } });
}

/**
 * `GET /instruments/:symbol/news?limit=&cursor=`: una página de las noticias de la ficha de un
 * instrumento (las suyas, las de un ETF parecido o las de unas categorías: ver `scope`). La primera
 * página de las de un valor pide la descarga al worker si los datos tienen más de 15 minutos.
 */
export function getInstrumentNews(
  symbol: string,
  query: InstrumentNewsQuery = {},
  options: ApiRequestOptions = {},
): Promise<InstrumentNewsResponse> {
  const { limit, cursor } = query;
  return fetchJson<InstrumentNewsResponse>(`${instrumentPath(symbol)}/news`, {
    ...options,
    query: { limit, cursor },
  });
}

/**
 * `GET /calendar/earnings?from=&to=&symbol=`: las empresas de EE.UU. que presentan resultados en un
 * rango de días de calendario (`YYYY-MM-DD`, el día de Nueva York), ordenadas por fecha, momento de
 * la sesión e ingresos estimados. Sin `from` ni `to` es la semana actual; el rango no puede pasar
 * de 31 días (113 con `symbol`). Nunca pide la descarga al worker: `state.refreshing` avisa de que
 * hay una en marcha.
 */
export function getEarningsCalendar(
  query: EarningsCalendarQuery = {},
  options: ApiRequestOptions = {},
): Promise<EarningsCalendarResponse> {
  const { from, to, symbol } = query;
  return fetchJson<EarningsCalendarResponse>('/calendar/earnings', {
    ...options,
    query: { from, to, symbol },
  });
}
