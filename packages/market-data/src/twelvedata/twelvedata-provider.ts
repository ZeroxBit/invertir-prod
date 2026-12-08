import {
  CANDLES_DEFAULT_LIMIT,
  CANDLES_MAX_LIMIT,
  MAX_SYMBOLS_PER_REQUEST,
  isIntraday,
  isValidSymbol,
  normalizeSymbol,
  type Candle,
  type Quote,
  type Timeframe,
  type Instrument,
  type InstrumentSummary,
} from '@invertir/shared';

import { CreditLimiter } from '../credit-limiter';
import { MarketDataError } from '../errors';
import { codeForStatus, isRecord, isTimeoutError, parseJson, toNumber } from '../internal/http';
import {
  settleQuoteFailures,
  stopsRequests,
  warnQuoteFailure,
  type QuoteFailure,
} from '../partial-failures';
import type { GetCandlesOptions, MarketDataProvider, ProviderErrorHandler } from '../provider';
import {
  INTERVAL_MAP,
  dedupeBySymbol,
  mapCandles,
  mapCryptoRow,
  mapEquityRow,
  mapForexRow,
  mapQuote,
  mapSearchRow,
  toSummary,
  type RankedInstrument,
} from './mappers';
import type {
  TdCryptoRow,
  TdForexRow,
  TdListResponse,
  TdQuote,
  TdSearchRow,
  TdStockRow,
  TdTimeSeriesValue,
} from './types';

/** URL base de la API de Twelve Data. */
export const TWELVE_DATA_BASE_URL = 'https://api.twelvedata.com';

/** Tiempo de espera por defecto de cada petición, en milisegundos. */
export const TWELVE_DATA_DEFAULT_TIMEOUT_MS = 15_000;

/** Créditos por minuto y por día del plan gratuito (Basic) de Twelve Data. */
const FREE_PLAN_PER_MINUTE = 8;
const FREE_PLAN_PER_DAY = 800;

/** Número de resultados que se piden a `/symbol_search` antes de filtrar (el máximo de la API). */
const SEARCH_FETCH_SIZE = 120;
const DEFAULT_SEARCH_LIMIT = 10;
const MAX_ERROR_MESSAGE_LENGTH = 300;

/** Opciones de {@link TwelveDataProvider}. */
export interface TwelveDataProviderOptions {
  /** Clave de API. Se envía solo en la cabecera `Authorization` y nunca aparece en los errores. */
  apiKey: string;
  /** URL base de la API; por defecto {@link TWELVE_DATA_BASE_URL}. */
  baseUrl?: string;
  /** Implementación de `fetch`; por defecto, el `fetch` global. Útil para tests. */
  fetch?: typeof fetch;
  /** Limitador de créditos; por defecto, uno con los límites del plan gratuito (8/min, 800/día). */
  limiter?: CreditLimiter;
  /** Tiempo de espera de cada petición en ms; por defecto 15 000. */
  timeoutMs?: number;
  /**
   * Se llama cuando `getQuotes` no puede obtener algunos lotes pero sí otros (se devuelven los
   * obtenidos): recibe el error y los símbolos del lote afectado. Por defecto, un `console.warn`
   * sin datos sensibles. Si lanza una excepción, se ignora.
   */
  onError?: ProviderErrorHandler;
}

type Params = Record<string, string | number | undefined>;

/** Formatea una fecha para `start_date`/`end_date` (UTC): con hora en intradía y sin ella en el resto. */
function formatTdDate(date: Date, interval: Timeframe): string {
  const iso = date.toISOString();
  return isIntraday(interval) ? `${iso.slice(0, 10)} ${iso.slice(11, 19)}` : iso.slice(0, 10);
}

/** Indica si el error significa que el símbolo pedido no existe. */
function isUnknownSymbolError(error: unknown): boolean {
  if (!(error instanceof MarketDataError)) return false;
  return (
    error.code === 'not_found' ||
    (error.code === 'bad_request' && /symbol|figi/i.test(error.message))
  );
}

/** Indica si el error significa que no hay datos en el rango pedido. */
function isNoDataError(error: unknown): boolean {
  return (
    error instanceof MarketDataError &&
    error.code === 'bad_request' &&
    /no data/i.test(error.message)
  );
}

/**
 * Proveedor de datos de mercado basado en la API REST de Twelve Data.
 *
 * - Gasta créditos solo en `/quote` y `/time_series` (1 por símbolo); el catálogo y la búsqueda
 *   no cuestan. Cada gasto pasa por un {@link CreditLimiter}.
 * - Los errores se traducen a {@link MarketDataError}; la clave de API nunca aparece en ellos.
 */
export class TwelveDataProvider implements MarketDataProvider {
  readonly name = 'twelvedata';

  // Campos privados de verdad (`#`): no salen en `JSON.stringify` ni en `console.log`.
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #limiter: CreditLimiter;
  readonly #timeoutMs: number;
  readonly #onError: ProviderErrorHandler;

  constructor(options: TwelveDataProviderOptions) {
    const apiKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
    if (apiKey === '') {
      throw new Error('TwelveDataProvider requiere una apiKey no vacía');
    }
    this.#apiKey = apiKey;
    this.#baseUrl = (options.baseUrl ?? TWELVE_DATA_BASE_URL).replace(/\/+$/, '');
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#limiter =
      options.limiter ??
      new CreditLimiter({ perMinute: FREE_PLAN_PER_MINUTE, perDay: FREE_PLAN_PER_DAY });
    this.#timeoutMs = options.timeoutMs ?? TWELVE_DATA_DEFAULT_TIMEOUT_MS;
    this.#onError = options.onError ?? warnQuoteFailure;
  }

  /**
   * Catálogo: acciones y ETF de las bolsas de EE.UU. admitidas ({@link ALLOWED_US_MICS}: NYSE,
   * Nasdaq, NYSE Arca, NYSE American y BATS; sin OTC ni IEX), pares de divisas cotizados en USD
   * (más USD/MXN) y criptomonedas contra USD. Si un símbolo aparece en varias de esas bolsas se
   * prefiere la de listado principal sobre BATS. Cada acción y ETF lleva su `micCode`.
   */
  async listInstruments(): Promise<Instrument[]> {
    const country = 'United States';
    const stocks = await this.request('/stocks', { country }, 0);
    const etfs = await this.request('/etfs', { country }, 0);
    const forexUsd = await this.request('/forex_pairs', { currency_quote: 'USD' }, 0);
    const forexMxn = await this.request('/forex_pairs', { symbol: 'USD/MXN' }, 0);
    const crypto = await this.request('/cryptocurrencies', { currency_quote: 'USD' }, 0);

    const ranked: RankedInstrument[] = [];
    const push = (item: RankedInstrument | undefined) => {
      if (item) ranked.push(item);
    };
    for (const row of this.rows<TdStockRow>(stocks)) push(mapEquityRow(row, 'stock'));
    for (const row of this.rows<TdStockRow>(etfs)) push(mapEquityRow(row, 'etf'));
    for (const row of this.rows<TdForexRow>(forexUsd)) push(mapForexRow(row));
    for (const row of this.rows<TdForexRow>(forexMxn)) push(mapForexRow(row));
    for (const row of this.rows<TdCryptoRow>(crypto)) push(mapCryptoRow(row));
    return dedupeBySymbol(ranked);
  }

  /**
   * Busca por símbolo o nombre con `/symbol_search` (no consume créditos). Solo devuelve valores
   * de las bolsas de EE.UU. admitidas (con su `micCode`) y las divisas y criptomonedas del
   * catálogo, en el orden de relevancia de la API.
   */
  async searchInstruments(
    query: string,
    limit: number = DEFAULT_SEARCH_LIMIT,
  ): Promise<InstrumentSummary[]> {
    const text = query.trim();
    if (text === '') return [];
    if (!Number.isInteger(limit) || limit < 1) {
      throw new MarketDataError('bad_request', 'limit debe ser un entero positivo');
    }
    const body = await this.request(
      '/symbol_search',
      { symbol: text, outputsize: SEARCH_FETCH_SIZE },
      0,
    );
    const ranked: RankedInstrument[] = [];
    for (const row of this.rows<TdSearchRow>(body)) {
      const item = mapSearchRow(row);
      if (item) ranked.push(item);
    }
    return dedupeBySymbol(ranked).slice(0, limit).map(toSummary);
  }

  /**
   * Cotizaciones con `/quote`, en el orden pedido. Pide hasta 50 símbolos por llamada (menos si el
   * límite por minuto es menor) y gasta 1 crédito por símbolo. Omite los símbolos inexistentes o
   * con formato inválido.
   *
   * Un lote que falla no deja sin cotización a los demás: se siguen pidiendo los lotes restantes
   * y se devuelven los obtenidos, avisando del fallo con `onError`. Tras `budget_exhausted`, `auth`
   * o `rate_limit` no se piden más lotes (los siguientes fallarían igual y gastarían créditos). Si
   * no se obtuvo ninguna cotización y algún lote falló, lanza el error (el que cortó, si lo hubo;
   * si no, el primero).
   */
  async getQuotes(symbols: string[]): Promise<Quote[]> {
    const requested = [...new Set(symbols.map(normalizeSymbol).filter(isValidSymbol))];
    // Una llamada cuesta tantos créditos como símbolos: nunca puede superar el límite por minuto.
    const batchSize = Math.max(1, Math.min(MAX_SYMBOLS_PER_REQUEST, this.#limiter.perMinute));
    const found = new Map<string, Quote>();
    const failures: QuoteFailure[] = [];
    for (let i = 0; i < requested.length; i += batchSize) {
      const batch = requested.slice(i, i + batchSize);
      try {
        for (const quote of await this.fetchQuoteBatch(batch)) found.set(quote.symbol, quote);
      } catch (error) {
        // Lo que no es un `MarketDataError` es un fallo del programa: no se disfraza de dato que falta.
        if (!(error instanceof MarketDataError)) throw error;
        // Con varios símbolos el error es de toda la llamada (los inexistentes ya se omiten dentro
        // del lote): `not_found` tampoco significa aquí «el símbolo no existe».
        const stopped = stopsRequests(error);
        failures.push({
          error,
          symbols: stopped ? requested.slice(i) : batch,
        });
        if (stopped) break;
      }
    }
    const quotes = requested.flatMap((symbol) => found.get(symbol) ?? []);
    settleQuoteFailures(this.name, failures, quotes.length, this.#onError);
    return quotes;
  }

  /**
   * Velas con `/time_series` (1 crédito), en orden ascendente y con la convención de tiempo de
   * `@invertir/shared`.
   *
   * @throws {MarketDataError} `not_found` si el símbolo no existe, `bad_request` si los
   * parámetros no son válidos.
   */
  async getCandles(
    symbol: string,
    interval: Timeframe,
    opts: GetCandlesOptions = {},
  ): Promise<Candle[]> {
    const normalized = normalizeSymbol(symbol);
    if (!isValidSymbol(normalized)) {
      throw new MarketDataError('bad_request', 'Símbolo inválido');
    }
    const tdInterval = INTERVAL_MAP[interval] as string | undefined;
    if (tdInterval === undefined) {
      throw new MarketDataError('bad_request', 'Intervalo no soportado');
    }
    const { from, to, limit } = opts;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new MarketDataError('bad_request', 'limit debe ser un entero positivo');
    }
    for (const date of [from, to]) {
      if (date !== undefined && Number.isNaN(date.getTime())) {
        throw new MarketDataError('bad_request', 'Fecha inválida en el rango de velas');
      }
    }
    const outputsize = Math.min(
      limit ?? (from ? CANDLES_MAX_LIMIT : CANDLES_DEFAULT_LIMIT),
      CANDLES_MAX_LIMIT,
    );

    let body: unknown;
    try {
      body = await this.request(
        '/time_series',
        {
          symbol: normalized,
          interval: tdInterval,
          timezone: 'UTC',
          outputsize,
          start_date: from ? formatTdDate(from, interval) : undefined,
          end_date: to ? formatTdDate(to, interval) : undefined,
        },
        1,
      );
    } catch (error) {
      if (isNoDataError(error)) return [];
      throw error;
    }
    const values = isRecord(body) && Array.isArray(body.values) ? (body.values as unknown[]) : [];
    const candles = mapCandles(values.filter(isRecord) as TdTimeSeriesValue[], interval);
    return candles.length > outputsize ? candles.slice(-outputsize) : candles;
  }

  /** Pide un lote de símbolos (de 1 a 50) y devuelve las cotizaciones válidas. */
  private async fetchQuoteBatch(batch: string[]): Promise<Quote[]> {
    let body: unknown;
    try {
      body = await this.request('/quote', { symbol: batch.join(',') }, batch.length);
    } catch (error) {
      // Con un solo símbolo, el error de la API significa que ese símbolo no existe.
      if (batch.length === 1 && isUnknownSymbolError(error)) return [];
      throw error;
    }
    if (!isRecord(body)) return [];

    const [first] = batch;
    // Con un solo símbolo la respuesta es la cotización; con varios, un mapa por símbolo.
    if (batch.length === 1 && first !== undefined && !isRecord(body[first])) {
      const quote = mapQuote(body as TdQuote, first);
      return quote ? [quote] : [];
    }
    const quotes: Quote[] = [];
    for (const symbol of batch) {
      const entry = body[symbol];
      if (!isRecord(entry)) continue;
      // Las entradas con `status: 'error'` (símbolo inexistente, etc.) se omiten.
      const quote = mapQuote(entry as TdQuote, symbol);
      if (quote) quotes.push(quote);
    }
    return quotes;
  }

  /** Extrae el arreglo `data` de las respuestas de listas. */
  private rows<T>(body: unknown): T[] {
    const data = (body as TdListResponse<T> | undefined)?.data;
    return Array.isArray(data) ? (data.filter(isRecord) as T[]) : [];
  }

  /**
   * Hace una petición GET autenticada. Antes reserva `cost` créditos en el limitador.
   *
   * @returns El cuerpo JSON ya validado: nunca una respuesta de error.
   */
  private async request(path: string, params: Params, cost: number): Promise<unknown> {
    await this.#limiter.acquire(cost);

    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    let response: Response;
    let bodyText: string;
    try {
      response = await this.#fetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: `apikey ${this.#apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      bodyText = await response.text();
    } catch (error) {
      throw this.networkError(path, error);
    }

    // Sincroniza el contador local con el que informa el proveedor para el minuto en curso.
    const used = toNumber(response.headers?.get('api-credits-used'));
    if (used !== undefined) this.#limiter.observeMinuteUsed(used);

    const json = parseJson(bodyText);
    const errorBody = isRecord(json) && json.status === 'error' ? json : undefined;
    if (!response.ok || errorBody) {
      // El cuerpo de error trae su propio `code`, que manda sobre el estado HTTP.
      const bodyCode = errorBody?.code;
      const status = typeof bodyCode === 'number' && bodyCode >= 400 ? bodyCode : response.status;
      const apiMessage = typeof errorBody?.message === 'string' ? errorBody.message : undefined;
      throw this.apiError(path, status, apiMessage);
    }
    if (json === undefined) {
      throw new MarketDataError(
        'provider',
        `Twelve Data devolvió una respuesta que no es JSON (${path})`,
      );
    }
    return json;
  }

  private apiError(path: string, status: number, apiMessage: string | undefined): MarketDataError {
    const code = codeForStatus(status);
    const detail = apiMessage
      ? `: ${this.redact(apiMessage).slice(0, MAX_ERROR_MESSAGE_LENGTH)}`
      : '';
    return new MarketDataError(code, `Twelve Data respondió ${status} en ${path}${detail}`, {
      status,
      retryable: code === 'rate_limit' || (code === 'provider' && status >= 500),
    });
  }

  private networkError(path: string, error: unknown): MarketDataError {
    if (isTimeoutError(error)) {
      return new MarketDataError(
        'network',
        `Tiempo de espera agotado (${this.#timeoutMs} ms) al consultar ${path} en Twelve Data`,
      );
    }
    const reason = error instanceof Error ? this.redact(error.message) : 'error desconocido';
    return new MarketDataError(
      'network',
      `Fallo de red al consultar ${path} en Twelve Data: ${reason}`,
    );
  }

  /** Oculta la clave de API en cualquier texto que vaya a un mensaje de error. */
  private redact(text: string): string {
    return text.split(this.#apiKey).join('[oculta]');
  }
}
