import type {
  CandlesQuery,
  CandlesResponse,
  InstrumentDetail,
  MarketOverview,
  Quote,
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
