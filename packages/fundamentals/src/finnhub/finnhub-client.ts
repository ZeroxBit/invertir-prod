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
 * Cliente de la API de Finnhub (plan gratuito): perfil, métricas, resultados trimestrales,
 * próximos resultados y recomendaciones de analistas. Es OPCIONAL en la plataforma: sin clave no se
 * crea y esas partes salen como "no disponibles".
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

  /** Recomendaciones de analistas por mes (`/stock/recommendation`), del más reciente al más antiguo. */
  async getRecommendations(symbol: string): Promise<RecommendationTrend[]> {
    const body = await this.request('/stock/recommendation', { symbol });
    const rows = Array.isArray(body) ? body : [];
    return rows
      .map(mapRecommendationRow)
      .filter((row): row is RecommendationTrend => row !== undefined)
      .sort((a, b) => b.period.localeCompare(a.period));
  }

  /** GET autenticado con límite de velocidad. Devuelve el cuerpo JSON ya validado. */
  private async request(path: string, params: Params): Promise<unknown> {
    const cleanSymbol = typeof params.symbol === 'string' ? params.symbol.trim().toUpperCase() : '';
    if (cleanSymbol === '' || !/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(cleanSymbol)) {
      throw new FundamentalsError('bad_request', 'Símbolo inválido', { retryable: false });
    }
    await this.#limiter.acquire();

    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries({ ...params, symbol: cleanSymbol })) {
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
