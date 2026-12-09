import type { EarningsReport, RecommendationTrend } from '@invertir/shared';

import { FundamentalsError } from '../errors';
import {
  codeForStatus,
  isRecord,
  isTimeoutError,
  parseJson,
  redactSecrets,
} from '../internal/http';
import { RequestLimiter, clockToMs, type Clock } from '../internal/limiter';
import {
  mapCalendarRow,
  mapEarningsRow,
  mapMetrics,
  mapProfile,
  mapRecommendationRow,
  type FinnhubMetrics,
  type FinnhubProfile,
} from './mappers';
import { mapEarningsCalendar, type FinnhubEarningsCalendar } from './calendar-mapper';
import {
  FINNHUB_NEWS_CATEGORIES,
  mapNewsArticles,
  type FinnhubNewsArticle,
  type FinnhubNewsCategory,
} from './news-mapper';

/** URL base de la API de Finnhub. */
export const FINNHUB_BASE_URL = 'https://finnhub.io/api/v1';

/** Tiempo de espera por defecto de cada petición, en milisegundos. */
export const FINNHUB_DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Peticiones por minuto que nos permitimos: 50 de las 60 del plan gratuito, para dejar margen a
 * otros procesos que compartan la clave.
 */
export const FINNHUB_REQUESTS_PER_MINUTE = 50;

/** Días de la ventana del calendario de resultados: el máximo que permite el plan gratuito. */
export const FINNHUB_CALENDAR_WINDOW_DAYS = 30;

const MS_PER_DAY = 86_400_000;
const MAX_ERROR_MESSAGE_LENGTH = 300;

/** Opciones de {@link FinnhubClient}. */
export interface FinnhubClientOptions {
  /** Clave de API. Se envía solo en la cabecera `X-Finnhub-Token` y nunca aparece en los errores. */
  apiKey: string;
  /** Implementación de `fetch`; por defecto, el `fetch` global. Útil para tests. */
  fetch?: typeof fetch;
  /** Limitador de peticiones; por defecto, uno de 50 por minuto. */
  limiter?: RequestLimiter;
  /** Reloj; por defecto, `Date.now`. Fija el inicio de la ventana del calendario de resultados. */
  now?: Clock;
  /** URL base de la API; por defecto {@link FINNHUB_BASE_URL}. */
  baseUrl?: string;
  /** Tiempo de espera de cada petición en ms; por defecto 15 000. */
  timeoutMs?: number;
}

type Params = Record<string, string | number | undefined>;

/**
 * Rango de fechas de {@link FinnhubClient.getCompanyNews} y
 * {@link FinnhubClient.getEarningsCalendar}: se usa el día UTC de cada extremo (ambos incluidos).
 */
export interface FinnhubDateRange {
  from: Date;
  to: Date;
}

/** Rango de fechas de {@link FinnhubClient.getCompanyNews}. */
export type FinnhubNewsRange = FinnhubDateRange;

/**
 * Cliente de la API de Finnhub (plan gratuito): perfil, métricas, resultados trimestrales,
 * próximos resultados, recomendaciones de analistas y noticias. Es OPCIONAL en la plataforma: sin
 * clave no se crea y esas partes salen como "no disponibles".
 *
 * - Como mucho 50 peticiones por minuto (ventana deslizante).
 * - La clave va en la cabecera `X-Finnhub-Token` y se oculta en cualquier error.
 * - Importes en unidades (Finnhub da la capitalización y las acciones en millones) y porcentajes
 *   como fracciones, como el resto de contratos de la plataforma.
 */
export class FinnhubClient {
  // Campos privados de verdad (`#`): no salen en `JSON.stringify` ni en `console.log`.
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #limiter: RequestLimiter;
  readonly #now: Clock;
  readonly #baseUrl: string;
  readonly #timeoutMs: number;

  constructor(options: FinnhubClientOptions) {
    const apiKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : '';
    if (apiKey === '') {
      throw new FundamentalsError('config', 'FinnhubClient requiere una apiKey no vacía', {
        retryable: false,
      });
    }
    this.#apiKey = apiKey;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = options.now ?? Date.now;
    this.#limiter =
      options.limiter ??
      new RequestLimiter({
        maxRequests: FINNHUB_REQUESTS_PER_MINUTE,
        windowMs: 60_000,
        now: this.#now,
      });
    this.#baseUrl = (options.baseUrl ?? FINNHUB_BASE_URL).replace(/\/+$/, '');
    this.#timeoutMs = options.timeoutMs ?? FINNHUB_DEFAULT_TIMEOUT_MS;
  }

  /** Perfil de la empresa (`/stock/profile2`). `null` si Finnhub no la conoce. */
  async getProfile(symbol: string): Promise<FinnhubProfile | null> {
    const body = await this.request('/stock/profile2', { symbol });
    return mapProfile(body);
  }

  /** Métricas clave (`/stock/metric`). `null` si Finnhub no tiene métricas de la empresa. */
  async getMetrics(symbol: string): Promise<FinnhubMetrics | null> {
    const body = await this.request('/stock/metric', { symbol, metric: 'all' });
    return mapMetrics(body);
  }

  /**
   * Resultados de los últimos trimestres (`/stock/earnings`; el plan gratuito da los 4 últimos), del
   * más reciente al más antiguo. El `periodEnd` es la fecha de calendario redondeada de Finnhub
   * (por ejemplo, `2026-09-30`), que no coincide con el cierre fiscal de la empresa: usa
   * `alignEarningsToQuarters` para emparejarlos con los trimestres de la SEC.
   */
  async getEarningsHistory(symbol: string): Promise<EarningsReport[]> {
    const body = await this.request('/stock/earnings', { symbol });
    const rows = Array.isArray(body) ? body : [];
    return rows
      .map(mapEarningsRow)
      .filter((row): row is EarningsReport => row !== undefined)
      .sort((a, b) => b.fiscalYear - a.fiscalYear || b.fiscalQuarter - a.fiscalQuarter);
  }

  /**
   * Próximos resultados (`/calendar/earnings`) en los próximos 30 días (el máximo del plan
   * gratuito): el más cercano que todavía no se ha presentado. `null` si no hay fecha prevista en
   * esa ventana.
   */
  async getNextEarnings(symbol: string): Promise<EarningsReport | null> {
    const today = new Date(clockToMs(this.#now())).toISOString().slice(0, 10);
    const to = new Date(clockToMs(this.#now()) + FINNHUB_CALENDAR_WINDOW_DAYS * MS_PER_DAY)
      .toISOString()
      .slice(0, 10);
    const body = await this.request('/calendar/earnings', { symbol, from: today, to });
    const rows =
      isRecord(body) && Array.isArray(body.earningsCalendar) ? body.earningsCalendar : [];
    const upcoming = rows
      .map(mapCalendarRow)
      .filter((row): row is EarningsReport => row !== undefined && row.epsActual === null)
      .sort((a, b) => (a.reportDate ?? '').localeCompare(b.reportDate ?? ''));
    return upcoming[0] ?? null;
  }

  /**
   * Calendario de resultados de TODO el mercado de EE.UU. (`/calendar/earnings` sin símbolo) entre
   * dos días UTC (ambos incluidos). Es aparte de {@link getNextEarnings}, que mira un solo símbolo.
   *
   * Finnhub devuelve como mucho {@link FINNHUB_CALENDAR_MAX_ROWS} filas; si hay más, se queda con
   * las de fecha más lejana y pierde las primeras sin avisar. `truncated` lo detecta (`received`
   * llegó al tope): quien llama debe partir el rango en trozos más cortos. Las filas salen limpias:
   * sin símbolos inválidos ni fechas fuera del rango, con un solo evento por (símbolo, día), por
   * fecha ascendente y luego por símbolo (ver {@link mapEarningsCalendar}).
   *
   * Un rango invertido (por día) o una fecha inválida dan `bad_request` sin salir a la red ni gastar
   * cupo. Un cuerpo sin la lista `earningsCalendar` es un error `provider`; una lista vacía, un
   * calendario sin eventos.
   */
  async getEarningsCalendar(range: FinnhubDateRange): Promise<FinnhubEarningsCalendar> {
    const days = dateRangeDays(range, 'del calendario');
    const body = await this.request('/calendar/earnings', days, { withSymbol: false });
    if (!isRecord(body) || !Array.isArray(body.earningsCalendar)) {
      throw new FundamentalsError(
        'provider',
        'Finnhub devolvió una respuesta inesperada en /calendar/earnings (falta la lista earningsCalendar)',
      );
    }
    return mapEarningsCalendar(body.earningsCalendar, days);
  }

  /** Recomendaciones de analistas por mes (`/stock/recommendation`), del más reciente al más antiguo. */
  async getRecommendations(symbol: string): Promise<RecommendationTrend[]> {
    const body = await this.request('/stock/recommendation', { symbol });
    const rows = Array.isArray(body) ? body : [];
    return rows
      .map(mapRecommendationRow)
      .filter((row): row is RecommendationTrend => row !== undefined)
      .sort((a, b) => b.period.localeCompare(a.period));
  }

  /**
   * Noticias generales del mercado (`/news?category=`), de la más reciente a la más antigua.
   * Finnhub da unas 100 (unas 20 horas en `general`). La `category` que trae cada noticia no
   * coincide siempre con la pedida y se ignora.
   *
   * Las noticias vienen LIMPIAS (sin HTML ni entidades, sin el sufijo del medio en el titular, con
   * un resumen de 280 caracteres como máximo) y se descartan las inválidas (ver
   * {@link mapNewsArticles}). Finnhub a veces responde 200 con una lista vacía de forma pasajera: se
   * devuelve `[]` sin más; reintentar es cosa de quien llama.
   */
  async getMarketNews(category: FinnhubNewsCategory): Promise<FinnhubNewsArticle[]> {
    if (!FINNHUB_NEWS_CATEGORIES.includes(category)) {
      throw new FundamentalsError('bad_request', 'Categoría de noticias inválida', {
        retryable: false,
      });
    }
    const body = await this.request('/news', { category }, { withSymbol: false });
    return this.mapNews('/news', body);
  }

  /**
   * Noticias de una empresa (`/company-news`) entre dos días UTC (ambos incluidos), de la más
   * reciente a la más antigua; Finnhub devuelve como mucho unas 250, las más recientes del rango.
   * Un símbolo desconocido da `[]`. Los valores de Londres (`CSPX.L`) dan un error `plan` (403).
   * Un rango invertido o una fecha inválida dan `bad_request` sin salir a la red.
   */
  async getCompanyNews(symbol: string, range: FinnhubNewsRange): Promise<FinnhubNewsArticle[]> {
    const { from, to } = dateRangeDays(range, 'noticias');
    const body = await this.request('/company-news', { symbol, from, to });
    return this.mapNews('/company-news', body);
  }

  private mapNews(path: string, body: unknown): FinnhubNewsArticle[] {
    if (!Array.isArray(body)) {
      throw new FundamentalsError(
        'provider',
        `Finnhub devolvió una respuesta inesperada en ${path} (se esperaba una lista)`,
      );
    }
    return mapNewsArticles(body, clockToMs(this.#now()));
  }

  /**
   * GET autenticado con límite de velocidad. Devuelve el cuerpo JSON ya validado. Salvo que se diga
   * lo contrario (`withSymbol: false`), exige `params.symbol` y lo normaliza.
   */
  private async request(
    path: string,
    params: Params,
    { withSymbol = true }: { withSymbol?: boolean } = {},
  ): Promise<unknown> {
    let query = params;
    if (withSymbol) {
      const cleanSymbol =
        typeof params.symbol === 'string' ? params.symbol.trim().toUpperCase() : '';
      if (cleanSymbol === '' || !/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(cleanSymbol)) {
        throw new FundamentalsError('bad_request', 'Símbolo inválido', { retryable: false });
      }
      query = { ...params, symbol: cleanSymbol };
    }
    await this.#limiter.acquire();

    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    let response: Response;
    let bodyText: string;
    try {
      response = await this.#fetch(url.toString(), {
        method: 'GET',
        headers: { 'X-Finnhub-Token': this.#apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      bodyText = await response.text();
    } catch (error) {
      throw this.networkError(path, error);
    }

    const json = parseJson(bodyText);
    if (!response.ok) {
      const apiMessage = isRecord(json) && typeof json.error === 'string' ? json.error : undefined;
      throw this.apiError(path, response.status, apiMessage);
    }
    if (json === undefined) {
      throw new FundamentalsError(
        'provider',
        `Finnhub devolvió una respuesta que no es JSON (${path})`,
      );
    }
    // Un 200 con `{ "error": "..." }` también es un error.
    if (isRecord(json) && typeof json.error === 'string') {
      throw this.apiError(path, 400, json.error);
    }
    return json;
  }

  private apiError(
    path: string,
    status: number,
    apiMessage: string | undefined,
  ): FundamentalsError {
    const code = codeForStatus(status);
    const detail = apiMessage
      ? `: ${this.redact(apiMessage).slice(0, MAX_ERROR_MESSAGE_LENGTH)}`
      : '';
    const note = status === 403 ? ' (el plan de Finnhub no incluye este dato)' : '';
    return new FundamentalsError(
      status === 403 ? 'plan' : code,
      `Finnhub respondió ${status} en ${path}${note}${detail}`,
      { status, retryable: code === 'rate_limit' || (code === 'provider' && status >= 500) },
    );
  }

  private networkError(path: string, error: unknown): FundamentalsError {
    if (isTimeoutError(error)) {
      return new FundamentalsError(
        'network',
        `Tiempo de espera agotado (${this.#timeoutMs} ms) al consultar ${path} en Finnhub`,
      );
    }
    const reason = error instanceof Error ? this.redact(error.message) : 'error desconocido';
    return new FundamentalsError(
      'network',
      `Fallo de red al consultar ${path} en Finnhub: ${reason}`,
    );
  }

  /** Oculta la clave de API en cualquier texto que vaya a un mensaje de error. */
  private redact(text: string): string {
    return redactSecrets(text, [this.#apiKey]);
  }
}

/** Día UTC (`YYYY-MM-DD`) de una fecha válida; `undefined` si no lo es o no cabe en cuatro cifras. */
function utcDay(value: unknown): string | undefined {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return undefined;
  const day = value.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
}

/**
 * Valida un rango de fechas (`getCompanyNews`, `getEarningsCalendar`): fechas válidas y `from` no
 * posterior a `to` (por día UTC). `what` completa el mensaje de error.
 */
function dateRangeDays(range: FinnhubDateRange, what: string): { from: string; to: string } {
  const from = utcDay(range?.from);
  const to = utcDay(range?.to);
  if (from === undefined || to === undefined) {
    throw new FundamentalsError('bad_request', `Rango de fechas de ${what} inválido`, {
      retryable: false,
    });
  }
  if (from > to) {
    throw new FundamentalsError(
      'bad_request',
      `Rango de fechas de ${what} invertido: "from" es posterior a "to"`,
      { retryable: false },
    );
  }
  return { from, to };
}
