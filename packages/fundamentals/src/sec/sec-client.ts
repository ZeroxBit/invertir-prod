import { FundamentalsError } from '../errors';
import {
  codeForStatus,
  isRecord,
  isTimeoutError,
  parseJson,
  parseRetryAfterMs,
  redactSecrets,
} from '../internal/http';
import { RequestLimiter, clockToMs, type Clock, type Sleep } from '../internal/limiter';
import { TickerMap, padCik, predecessorCiks } from './tickers';
import type { SecCompanyFacts, SecSubmissions } from './types';

/** Servidor de la API de datos de la SEC (`companyfacts` y `submissions`). */
export const SEC_DATA_URL = 'https://data.sec.gov';

/** Servidor de los archivos públicos de la SEC (`company_tickers.json`). */
export const SEC_WWW_URL = 'https://www.sec.gov';

/** Tiempo de espera por defecto de cada petición, en milisegundos (`companyfacts` pesa varios MB). */
export const SEC_DEFAULT_TIMEOUT_MS = 30_000;

/** Intervalo mínimo entre peticiones por defecto: 200 ms, es decir, como mucho 5 por segundo. */
export const SEC_DEFAULT_MIN_INTERVAL_MS = 200;

/** Tiempo que se conserva en memoria el mapa de tickers: 24 horas. */
export const SEC_TICKER_MAP_TTL_MS = 24 * 60 * 60 * 1000;

/** Reintentos por defecto ante 429 y 5xx (además del primer intento). */
export const SEC_DEFAULT_MAX_RETRIES = 3;

/** Espera máxima entre reintentos, en milisegundos. */
const MAX_BACKOFF_MS = 30_000;

/** Opciones de {@link SecClient}. */
export interface SecClientOptions {
  /**
   * Identificación que la SEC exige en cada petición: nombre y correo de contacto (variable
   * `SEC_USER_AGENT`), por ejemplo `Nombre Apellido nombre@correo.com`. Contiene un dato personal:
   * nunca aparece en errores ni registros.
   */
  userAgent: string;
  /** Implementación de `fetch`; por defecto, el `fetch` global. Útil para tests. */
  fetch?: typeof fetch;
  /** Reloj; por defecto, `Date.now`. Gobierna la caché de 24 h del mapa de tickers. */
  now?: Clock;
  /** Espera; por defecto, un `setTimeout`. Se usa para el límite de velocidad y los reintentos. */
  sleep?: Sleep;
  /** Tiempo mínimo entre peticiones en ms; por defecto 200 (5 por segundo, el máximo que usamos). */
  minIntervalMs?: number;
  /** Tiempo de espera de cada petición en ms; por defecto 30 000. */
  timeoutMs?: number;
  /** Reintentos ante 429 y 5xx; por defecto 3. */
  maxRetries?: number;
}

/** Los datos de una empresa listos para normalizar: sus hechos (con los de sus predecesores) y su ficha. */
export interface SecCompanyData {
  /** Símbolo canónico pedido. */
  symbol: string;
  /** CIK actual de la empresa (10 dígitos). */
  cik: string;
  /** Nombre de la empresa en el archivo de tickers de la SEC. */
  title: string;
  /** Hechos contables: primero los del CIK actual y luego los de los predecesores que tengan datos. */
  facts: SecCompanyFacts[];
  /** Ficha de la empresa del CIK actual, o `null` si la SEC no la tiene. */
  submissions: SecSubmissions | null;
}

/**
 * Cliente de la API pública de la SEC (EDGAR).
 *
 * - Exige un `userAgent` con nombre y correo: sin él, el constructor lanza un error `config`.
 * - Como mucho 5 peticiones por segundo (intervalo mínimo de 200 ms), con reloj y espera inyectables.
 * - Ante 429 y 5xx reintenta con espera (respeta `Retry-After`); un 404 es "sin datos" (`null`).
 * - Los errores son {@link FundamentalsError}; el `userAgent` nunca aparece en ellos.
 */
export class SecClient {
  // Campos privados de verdad (`#`): no salen en `JSON.stringify` ni en `console.log`.
  readonly #userAgent: string;
  readonly #fetch: typeof fetch;
  readonly #now: Clock;
  readonly #sleep: Sleep;
  readonly #limiter: RequestLimiter;
  readonly #timeoutMs: number;
  readonly #maxRetries: number;
  #tickers: { map: TickerMap; at: number } | undefined;
  #tickersInFlight: Promise<TickerMap> | undefined;

  constructor(options: SecClientOptions) {
    const userAgent = typeof options.userAgent === 'string' ? options.userAgent.trim() : '';
    if (userAgent === '') {
      throw new FundamentalsError(
        'config',
        'Falta SEC_USER_AGENT: la SEC exige identificarse en cada petición con un nombre y un ' +
          'correo de contacto (por ejemplo, "Nombre Apellido nombre@correo.com")',
        { retryable: false },
      );
    }
    this.#userAgent = userAgent;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#limiter = new RequestLimiter({
      minIntervalMs: options.minIntervalMs ?? SEC_DEFAULT_MIN_INTERVAL_MS,
      now: this.#now,
      sleep: this.#sleep,
    });
    this.#timeoutMs = options.timeoutMs ?? SEC_DEFAULT_TIMEOUT_MS;
    this.#maxRetries = options.maxRetries ?? SEC_DEFAULT_MAX_RETRIES;
  }

  /**
   * Mapa de tickers → CIK (`company_tickers.json`). Se guarda en memoria 24 horas; si la descarga
   * falla y hay una copia anterior, se devuelve esa.
   */
  async getTickerMap(): Promise<TickerMap> {
    const cached = this.#tickers;
    if (cached && clockToMs(this.#now()) - cached.at < SEC_TICKER_MAP_TTL_MS) return cached.map;
    if (this.#tickersInFlight) return this.#tickersInFlight;

    this.#tickersInFlight = (async () => {
      try {
        const body = await this.request(`${SEC_WWW_URL}/files/company_tickers.json`, false);
        const map = new TickerMap(body);
        if (map.size === 0) {
          throw new FundamentalsError('provider', 'La SEC devolvió un archivo de tickers vacío');
        }
        this.#tickers = { map, at: clockToMs(this.#now()) };
        return map;
      } catch (error) {
        if (cached) return cached.map;
        throw error;
      } finally {
        this.#tickersInFlight = undefined;
      }
    })();
    return this.#tickersInFlight;
  }

  /**
   * Hechos contables de una empresa (`companyfacts`). `null` si la SEC no tiene datos (404) o el
   * CIK no es válido.
   */
  async getCompanyFacts(cik: number | string): Promise<SecCompanyFacts | null> {
    const padded = padCik(cik);
    if (padded === undefined) return null;
    const body = await this.request(
      `${SEC_DATA_URL}/api/xbrl/companyfacts/CIK${padded}.json`,
      true,
    );
    if (body === null) return null;
    if (!isRecord(body) || !isRecord(body.facts)) {
      throw new FundamentalsError('provider', 'La SEC devolvió unos hechos contables inesperados');
    }
    return body as SecCompanyFacts;
  }

  /**
   * Ficha de la empresa e informes recientes (`submissions`). `null` si la SEC no tiene datos (404)
   * o el CIK no es válido.
   */
  async getSubmissions(cik: number | string): Promise<SecSubmissions | null> {
    const padded = padCik(cik);
    if (padded === undefined) return null;
    const body = await this.request(`${SEC_DATA_URL}/submissions/CIK${padded}.json`, true);
    if (body === null) return null;
    if (!isRecord(body)) {
      throw new FundamentalsError('provider', 'La SEC devolvió una ficha de empresa inesperada');
    }
    return body as SecSubmissions;
  }

  /**
   * Descarga todo lo necesario para normalizar los fundamentales de un símbolo: resuelve su CIK, y
   * baja los hechos del CIK actual y de sus predecesores (tabla `PREDECESSOR_CIKS`) y la ficha.
   * `null` si la SEC no conoce el símbolo.
   */
  async getCompanyData(symbol: string): Promise<SecCompanyData | null> {
    const entry = (await this.getTickerMap()).get(symbol);
    if (!entry) return null;
    const facts: SecCompanyFacts[] = [];
    for (const cik of [entry.cik, ...predecessorCiks(entry.symbol)]) {
      const companyFacts = await this.getCompanyFacts(cik);
      if (companyFacts) facts.push(companyFacts);
    }
    const submissions = await this.getSubmissions(entry.cik);
    return { symbol: entry.symbol, cik: entry.cik, title: entry.title, facts, submissions };
  }

  /**
   * GET con límite de velocidad y reintentos. Devuelve el JSON, o `null` si el estado es 404 y
   * `nullOn404` es `true`.
   */
  private async request(url: string, nullOn404: boolean): Promise<unknown> {
    const path = new URL(url).pathname;
    for (let attempt = 0; ; attempt++) {
      await this.#limiter.acquire();

      let response: Response;
      let text: string;
      try {
        response = await this.#fetch(url, {
          method: 'GET',
          headers: { 'User-Agent': this.#userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(this.#timeoutMs),
        });
        text = await response.text();
      } catch (error) {
        throw this.networkError(path, error);
      }

      if (response.ok) {
        const json = parseJson(text);
        if (json === undefined) {
          throw new FundamentalsError(
            'provider',
            `La SEC devolvió una respuesta que no es JSON (${path})`,
          );
        }
        return json;
      }
      if (response.status === 404 && nullOn404) return null;

      const transient = response.status === 429 || response.status >= 500;
      if (transient && attempt < this.#maxRetries) {
        const retryAfter = parseRetryAfterMs(
          response.headers?.get('retry-after'),
          clockToMs(this.#now()),
        );
        const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);
        await this.#sleep(Math.min(MAX_BACKOFF_MS, retryAfter ?? backoff));
        continue;
      }
      throw this.statusError(path, response.status);
    }
  }

  private statusError(path: string, status: number): FundamentalsError {
    const code = codeForStatus(status);
    const hint =
      code === 'auth'
        ? ' (revisa que SEC_USER_AGENT tenga un nombre y un correo de contacto válidos)'
        : '';
    return new FundamentalsError(code, `La SEC respondió ${status} en ${path}${hint}`, {
      status,
      retryable: code === 'rate_limit' || (code === 'provider' && status >= 500),
    });
  }

  private networkError(path: string, error: unknown): FundamentalsError {
    if (isTimeoutError(error)) {
      return new FundamentalsError(
        'network',
        `Tiempo de espera agotado (${this.#timeoutMs} ms) al consultar ${path} en la SEC`,
      );
    }
    const reason =
      error instanceof Error
        ? redactSecrets(error.message, [this.#userAgent])
        : 'error desconocido';
    return new FundamentalsError(
      'network',
      `Fallo de red al consultar ${path} en la SEC: ${reason}`,
    );
  }
}
