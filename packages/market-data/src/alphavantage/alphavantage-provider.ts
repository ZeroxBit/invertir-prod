import {
  isTimeframe,
  isIntraday,
  isValidSymbol,
  normalizeSymbol,
  type Candle,
  type Quote,
  type Timeframe,
  type Instrument,
  type InstrumentSummary,
} from '@invertir/shared';

import { resolveCandleWindow } from '../candle-window';
import { CreditLimiter, clockToMs, type Clock, type Sleep } from '../credit-limiter';
import { MarketDataError, type MarketDataErrorCode } from '../errors';
import { codeForStatus, isRecord, isTimeoutError, parseJson } from '../internal/http';
import {
  DAILY_ONLY_MESSAGE,
  IRISH_ETFS,
  cloneIrishInstrument,
  getIrishEtf,
  type IrishEtfEntry,
} from '../ireland';
import {
  settleQuoteFailures,
  stopsRequests,
  warnQuoteFailure,
  type QuoteFailure,
} from '../partial-failures';
import type { GetCandlesOptions, MarketDataProvider, ProviderErrorHandler } from '../provider';
import { searchLocal } from '../search';
import {
  aggregateDaily,
  classifyErrorMessage,
  classifyNotice,
  isAggregatedInterval,
  parseDailySeries,
  quoteFromDaily,
} from './mappers';

/** URL base de la API de Alpha Vantage. */
export const ALPHA_VANTAGE_BASE_URL = 'https://www.alphavantage.co/query';
/** Peticiones por día del plan gratuito de Alpha Vantage. */
export const ALPHA_VANTAGE_DEFAULT_REQUESTS_PER_DAY = 25;
/** Pausa mínima entre peticiones (el plan gratuito admite 1 por segundo, con un margen). */
export const ALPHA_VANTAGE_DEFAULT_MIN_INTERVAL_MS = 1100;
/** Tiempo que se conserva en memoria la serie diaria de un símbolo (6 horas). */
export const ALPHA_VANTAGE_DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/** Tiempo de espera por defecto de cada petición, en milisegundos. */
export const ALPHA_VANTAGE_DEFAULT_TIMEOUT_MS = 15_000;

/** Peticiones por minuto que admite el limitador: el verdadero freno es `minIntervalMs`. */
const PER_MINUTE_CEILING = 60;
const DEFAULT_SEARCH_LIMIT = 10;
const MAX_ERROR_MESSAGE_LENGTH = 300;

/** Opciones de {@link AlphaVantageProvider}. */
export interface AlphaVantageProviderOptions {
  /**
   * Clave de API. Alpha Vantage no admite cabeceras de autenticación: la clave viaja en el
   * parámetro `apikey` de la URL, así que se oculta en cualquier mensaje de error.
   */
  apiKey: string;
  /** URL base; por defecto {@link ALPHA_VANTAGE_BASE_URL}. */
  baseUrl?: string;
  /** Implementación de `fetch`; por defecto, el `fetch` global. Útil para tests. */
  fetch?: typeof fetch;
  /** Reloj del limitador y de la caché; por defecto, `Date.now`. */
  now?: Clock;
  /** Espera del limitador y del reintento; por defecto, un `setTimeout`. */
  sleep?: Sleep;
  /** Tope de peticiones por día UTC; por defecto 25. Se ignora si se pasa `limiter`. */
  requestsPerDay?: number;
  /** Pausa mínima entre peticiones, en ms; por defecto 1100. Se ignora si se pasa `limiter`. */
  minIntervalMs?: number;
  /** Limitador propio, en lugar del que se crea con `requestsPerDay` y `minIntervalMs`. */
  limiter?: CreditLimiter;
  /** Vigencia de la caché de series diarias en ms; por defecto 6 h. Con 0 no se usa caché. */
  cacheTtlMs?: number;
  /**
   * Tamaño de la serie: `compact` (100 sesiones, por defecto) o `full` (el histórico completo,
   * que puede ser premium). Si `full` falla por el plan, se recurre a `compact`.
   */
  outputSize?: 'compact' | 'full';
  /** Tiempo de espera de cada petición en ms; por defecto 15 000. */
  timeoutMs?: number;
  /**
   * Se llama cuando `getQuotes` no puede obtener algunos símbolos pero sí otros (se devuelven los
   * obtenidos): recibe el error y los símbolos afectados. Por defecto, un `console.warn` sin datos
   * sensibles. Si lanza una excepción, se ignora.
   */
  onError?: ProviderErrorHandler;
}

type Params = Record<string, string>;

interface CacheEntry {
  at: number;
  candles: Candle[];
}

/**
 * Proveedor de datos de mercado basado en Alpha Vantage, SOLO para la lista curada de ETF
 * domiciliados en Irlanda (ver {@link IRISH_ETFS}) que cotizan en Londres o en Xetra.
 *
 * - Una sola fuente: `TIME_SERIES_DAILY`. De ahí salen las velas `1d` (y las `1w` y `1M`, agregadas)
 *   y también la cotización, derivada de las dos últimas velas. No hay datos intradía.
 * - La serie diaria de cada símbolo se guarda en memoria (6 h por defecto): `getQuotes` y
 *   `getCandles` del mismo símbolo cuestan una sola petición. Las peticiones simultáneas por el
 *   mismo símbolo comparten la misma llamada.
 * - Plan gratuito: 25 peticiones al día y 1 por segundo. Un {@link CreditLimiter} separa las
 *   peticiones (1100 ms) y lanza `budget_exhausted` al agotar el cupo diario.
 * - `listInstruments` y `searchInstruments` trabajan en local sobre la lista curada, sin peticiones.
 * - `getQuotes` tolera que falle un símbolo: ver {@link AlphaVantageProvider.getQuotes}.
 */
export class AlphaVantageProvider implements MarketDataProvider {
  readonly name = 'alphavantage';

  // Campos privados de verdad (`#`): no salen en `JSON.stringify` ni en `console.log`.
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #now: Clock;
  readonly #sleep: Sleep;
  readonly #minIntervalMs: number;
  readonly #limiter: CreditLimiter;
  readonly #cacheTtlMs: number;
  readonly #outputSize: 'compact' | 'full';
  readonly #timeoutMs: number;
  readonly #onError: ProviderErrorHandler;
  readonly #cache = new Map<string, CacheEntry>();
  readonly #inflight = new Map<string, Promise<Candle[]>>();

  constructor(options: AlphaVantageProviderOptions) {
    const apiKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
    if (apiKey === '') {
      throw new Error('AlphaVantageProvider requiere una apiKey no vacía');
    }
    this.#apiKey = apiKey;
    this.#baseUrl = options.baseUrl ?? ALPHA_VANTAGE_BASE_URL;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#minIntervalMs = options.minIntervalMs ?? ALPHA_VANTAGE_DEFAULT_MIN_INTERVAL_MS;
    this.#limiter =
      options.limiter ??
      new CreditLimiter({
        perMinute: PER_MINUTE_CEILING,
        perDay: options.requestsPerDay ?? ALPHA_VANTAGE_DEFAULT_REQUESTS_PER_DAY,
        minIntervalMs: this.#minIntervalMs,
        now: this.#now,
        sleep: this.#sleep,
      });
    this.#cacheTtlMs = options.cacheTtlMs ?? ALPHA_VANTAGE_DEFAULT_CACHE_TTL_MS;
    this.#outputSize = options.outputSize ?? 'compact';
    this.#timeoutMs = options.timeoutMs ?? ALPHA_VANTAGE_DEFAULT_TIMEOUT_MS;
    this.#onError = options.onError ?? warnQuoteFailure;
  }

  /** La lista curada de ETF irlandeses, en local y sin peticiones. */
  async listInstruments(): Promise<Instrument[]> {
    return IRISH_ETFS.map(cloneIrishInstrument);
  }

  /** Busca en la lista curada por símbolo o nombre, en local y sin peticiones. */
  async searchInstruments(
    query: string,
    limit: number = DEFAULT_SEARCH_LIMIT,
  ): Promise<InstrumentSummary[]> {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new MarketDataError('bad_request', 'limit debe ser un entero positivo');
    }
    return searchLocal(
      IRISH_ETFS,
      query,
      limit,
      (entry) => entry.instrument.symbol,
      (entry) => entry.instrument.name,
    ).map(({ instrument }) => ({
      symbol: instrument.symbol,
      name: instrument.name,
      exchange: instrument.exchange,
      type: instrument.type,
      currency: instrument.currency,
      ...(instrument.micCode !== undefined ? { micCode: instrument.micCode } : {}),
    }));
  }

  /**
   * Cotizaciones derivadas de la serie diaria (no se usa `GLOBAL_QUOTE`), en el orden pedido. Omite
   * los símbolos que no son de la lista curada. Cada símbolo sin caché cuesta una petición; los que
   * están en caché no cuestan ninguna, ni siquiera con el cupo agotado.
   *
   * Un símbolo que falla no deja sin cotización a los demás:
   * - `not_found` se omite sin más (es lo que dice el contrato para los símbolos que no existen);
   * - un fallo propio del símbolo o transitorio (respuesta sin serie, red, 5xx, tiempo agotado,
   *   `Invalid API call` intermitente...) omite ese símbolo y se sigue con los demás;
   * - `budget_exhausted`, `auth` y `rate_limit` (este, tras el único reintento tras esperar) cortan:
   *   no se piden más símbolos, pero sí se devuelven los que ya estaban en caché;
   * - los fallos se avisan con `onError` (ver {@link AlphaVantageProviderOptions.onError});
   * - si no se obtuvo ninguna cotización y hubo algún fallo que no fuera `not_found`, lanza el error
   *   (el que cortó, si lo hubo; si no, el primero). Si todo fue `not_found`, devuelve `[]`.
   */
  async getQuotes(symbols: string[]): Promise<Quote[]> {
    const entries = [...new Set(symbols.map(normalizeSymbol).filter(isValidSymbol))]
      .map((symbol) => getIrishEtf(symbol))
      .filter((entry): entry is IrishEtfEntry => entry !== undefined);

    const series = new Map<string, Candle[]>();
    const failures: QuoteFailure[] = [];
    let stop: QuoteFailure | undefined;
    for (const entry of entries) {
      const symbol = entry.instrument.symbol;
      // La caché va antes que el corte: tras agotar el cupo, lo que ya está en memoria sigue valiendo.
      const cached = this.cachedSeries(entry);
      if (cached) {
        series.set(symbol, cached);
        continue;
      }
      if (stop) {
        stop.symbols.push(symbol);
        continue;
      }
      try {
        series.set(symbol, await this.dailySeries(entry));
      } catch (error) {
        // Lo que no es un `MarketDataError` es un fallo del programa: no se disfraza de dato que falta.
        if (!(error instanceof MarketDataError)) throw error;
        if (error.code === 'not_found') continue;
        const failure: QuoteFailure = { error, symbols: [symbol] };
        failures.push(failure);
        if (stopsRequests(error)) stop = failure;
      }
    }

    const quotes = entries.flatMap((entry) => {
      const quote = quoteFromDaily(
        entry.instrument.symbol,
        series.get(entry.instrument.symbol) ?? [],
      );
      return quote ? [quote] : [];
    });
    settleQuoteFailures(this.name, failures, quotes.length, this.#onError);
    return quotes;
  }

  /**
   * Velas `1d`, `1w` y `1M` en orden ascendente. Las semanales y mensuales se agregan de la serie
   * diaria (fechadas el lunes y el día 1), que con `compact` son las últimas 100 sesiones.
   *
   * @throws {MarketDataError} `plan` para intervalos intradía (solo hay velas diarias),
   * `not_found` si el símbolo no es de la lista curada, `bad_request` si los parámetros no son
   * válidos, y los errores de la API (`rate_limit`, `budget_exhausted`, `auth`...). Un `Invalid API
   * call` de Alpha Vantage es `provider` con `retryable: true` (es intermitente), no `not_found`.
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
    if (!isTimeframe(interval)) {
      throw new MarketDataError('bad_request', 'Intervalo no soportado');
    }
    const window = resolveCandleWindow(opts);
    const entry = getIrishEtf(normalized);
    if (!entry) {
      throw new MarketDataError(
        'not_found',
        `Alpha Vantage solo cubre los ETF irlandeses de la lista curada (símbolo: ${normalized})`,
      );
    }
    if (isIntraday(interval)) {
      throw new MarketDataError('plan', DAILY_ONLY_MESSAGE, { retryable: false });
    }

    const daily = await this.dailySeries(entry);
    const candles = isAggregatedInterval(interval) ? aggregateDaily(daily, interval) : daily;
    // Las velas diarias o mayores llevan la fecha de la sesión: `from` se compara por día.
    const fromDaySec = Math.floor(window.fromSec / 86_400) * 86_400;
    const selected = candles.filter((c) => c.time >= fromDaySec && c.time <= window.toSec);
    return selected.slice(-window.maxCandles).map((c) => ({ ...c }));
  }

  /** Serie diaria de un símbolo si está en caché y no ha caducado (no hace peticiones). */
  private cachedSeries(entry: IrishEtfEntry): Candle[] | undefined {
    const cached = this.#cache.get(entry.providerSymbol);
    return cached && clockToMs(this.#now()) - cached.at < this.#cacheTtlMs
      ? cached.candles
      : undefined;
  }

  /** Serie diaria de un símbolo: de la caché, de una petición en curso o de una nueva. */
  private dailySeries(entry: IrishEtfEntry): Promise<Candle[]> {
    const key = entry.providerSymbol;
    const cached = this.cachedSeries(entry);
    if (cached) return Promise.resolve(cached);
    const pending = this.#inflight.get(key);
    if (pending) return pending;

    const request = this.fetchDailySeries(key)
      .then((candles) => {
        this.#cache.set(key, { at: clockToMs(this.#now()), candles });
        return candles;
      })
      .finally(() => {
        this.#inflight.delete(key);
      });
    this.#inflight.set(key, request);
    return request;
  }

  /** Pide `TIME_SERIES_DAILY`; si `full` es premium en el plan, recurre a `compact`. */
  private async fetchDailySeries(providerSymbol: string): Promise<Candle[]> {
    let outputsize = this.#outputSize;
    for (;;) {
      try {
        const body = await this.request({
          function: 'TIME_SERIES_DAILY',
          symbol: providerSymbol,
          outputsize,
        });
        const candles = parseDailySeries(body);
        if (!candles) {
          throw new MarketDataError(
            'provider',
            'Alpha Vantage devolvió una respuesta sin la serie diaria',
          );
        }
        return candles;
      } catch (error) {
        if (outputsize === 'full' && error instanceof MarketDataError && error.code === 'plan') {
          outputsize = 'compact';
          continue;
        }
        throw error;
      }
    }
  }

  /** Hace una petición; si salta el límite por segundo, espera el intervalo y reintenta UNA vez. */
  private async request(params: Params): Promise<Record<string, unknown>> {
    try {
      return await this.requestOnce(params);
    } catch (error) {
      if (error instanceof MarketDataError && error.code === 'rate_limit') {
        await this.#sleep(this.#minIntervalMs);
        return this.requestOnce(params);
      }
      throw error;
    }
  }

  /**
   * Una petición GET. Reserva 1 petición en el limitador y traduce los errores: Alpha Vantage
   * responde con HTTP 200 y un `Information`, `Note` o `Error Message` en el cuerpo.
   */
  private async requestOnce(params: Params): Promise<Record<string, unknown>> {
    await this.#limiter.acquire(1);

    const url = new URL(this.#baseUrl);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    url.searchParams.set('apikey', this.#apiKey);

    let response: Response;
    let bodyText: string;
    try {
      response = await this.#fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      bodyText = await response.text();
    } catch (error) {
      throw this.networkError(error);
    }

    const json = parseJson(bodyText);
    if (!response.ok) {
      const code = codeForStatus(response.status);
      throw this.apiError(code, `respondió ${response.status}`, undefined, response.status);
    }
    if (!isRecord(json)) {
      throw new MarketDataError('provider', 'Alpha Vantage devolvió una respuesta que no es JSON');
    }

    const errorMessage = json['Error Message'];
    if (typeof errorMessage === 'string') {
      const code = classifyErrorMessage(errorMessage);
      // "Invalid API call" de un símbolo válido es intermitente: se marca reintentable, pero el
      // adaptador NO reintenta por su cuenta (cada intento gastaría una de las 25 peticiones diarias).
      const transient = code === 'provider';
      throw this.apiError(
        code,
        transient ? 'rechazó la petición (suele ser transitorio)' : 'rechazó la petición',
        errorMessage,
        undefined,
        transient ? true : undefined,
      );
    }
    const notice = json['Information'] ?? json['Note'];
    if (typeof notice === 'string') {
      throw this.apiError(classifyNotice(notice), 'avisó', notice);
    }
    return json;
  }

  private apiError(
    code: MarketDataErrorCode,
    summary: string,
    apiMessage?: string,
    status?: number,
    retryable?: boolean,
  ): MarketDataError {
    const detail = apiMessage
      ? `: ${this.redact(apiMessage).slice(0, MAX_ERROR_MESSAGE_LENGTH)}`
      : '';
    return new MarketDataError(code, `Alpha Vantage ${summary}${detail}`, {
      ...(status !== undefined ? { status } : {}),
      retryable:
        retryable ?? (code === 'rate_limit' || (code === 'provider' && (status ?? 0) >= 500)),
    });
  }

  private networkError(error: unknown): MarketDataError {
    if (isTimeoutError(error)) {
      return new MarketDataError(
        'network',
        `Tiempo de espera agotado (${this.#timeoutMs} ms) al consultar Alpha Vantage`,
      );
    }
    const reason = error instanceof Error ? this.redact(error.message) : 'error desconocido';
    return new MarketDataError('network', `Fallo de red al consultar Alpha Vantage: ${reason}`);
  }

  /**
   * Oculta la clave en cualquier texto que vaya a un mensaje de error. La clave va en la URL, así
   * que además de la clave exacta (y su forma codificada) se tapa cualquier `apikey=...`.
   */
  private redact(text: string): string {
    return text
      .split(this.#apiKey)
      .join('[oculta]')
      .split(encodeURIComponent(this.#apiKey))
      .join('[oculta]')
      .replace(/apikey=[^&\s"']*/gi, 'apikey=[oculta]');
  }
}
