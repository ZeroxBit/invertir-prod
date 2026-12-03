import { ApiError, isApiErrorBody } from './errors';

/** Prefijo de la API REST (`GET /health` queda fuera de él). */
export const API_PREFIX = '/api/v1';

/** Tiempo máximo de espera por defecto. Es largo para no cortar una respuesta lenta pero acotado. */
export const DEFAULT_TIMEOUT_MS = 8000;

/** Valores admitidos en la query de una petición; `undefined` y `null` se omiten. */
export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export interface FetchJsonInit extends RequestInit {
  /** Tiempo máximo de espera en milisegundos (por defecto {@link DEFAULT_TIMEOUT_MS}). */
  timeoutMs?: number;
  /** Parámetros de consulta; se codifican con `URLSearchParams`. */
  query?: QueryParams;
}

/**
 * Opciones comunes de las funciones de `@/lib/api`.
 *
 * - `signal`: para cancelar la petición (por ejemplo, en un autocompletado).
 * - `cache` y `next`: se pasan a `fetch`. En componentes de servidor pide `cache: 'no-store'` para
 *   datos que cambian en cada petición o `next: { revalidate: 60 }` para cachearlos.
 * - `timeoutMs`: tiempo máximo de espera.
 */
export type ApiRequestOptions = Pick<FetchJsonInit, 'signal' | 'cache' | 'next' | 'timeoutMs'>;

/**
 * URL base de la API (`NEXT_PUBLIC_API_URL`, sin barra final), o `null` si no está definida.
 *
 * Se lee con `process.env.NEXT_PUBLIC_API_URL` tal cual: es lo que Next sustituye por su valor en
 * el bundle del navegador.
 */
export function getApiBaseUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_API_URL;
  const base = raw?.trim().replace(/\/+$/, '');
  return base ? base : null;
}

/** Construye `?a=1&b=2` (o una cadena vacía) con los parámetros que tengan valor. */
export function buildQueryString(query: QueryParams | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * Pide JSON a la API y lo devuelve tipado. Funciona en el servidor (RSC) y en el navegador.
 *
 * `path` es la ruta DESPUÉS del prefijo `/api/v1` (por ejemplo, `/instruments/AAPL`). Los segmentos
 * variables deben ir ya codificados con `encodeURIComponent` (`EUR%2FUSD`).
 *
 * Errores:
 * - {@link ApiError} con `kind: 'http'` si la API responde con un estado de error;
 * - {@link ApiError} con `status: 0` y `kind: 'network'` o `'timeout'` si no hay respuesta;
 * - {@link ApiError} con `kind: 'invalid-response'` si el cuerpo de un éxito no es JSON (salvo un
 *   204, que devuelve `undefined`);
 * - el `AbortError` original si quien llama cancela con su propio `signal`.
 */
export async function fetchJson<T>(path: string, init: FetchJsonInit = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, query, signal: callerSignal, headers, ...rest } = init;

  const base = getApiBaseUrl();
  if (!base) {
    throw new ApiError(0, null, {
      kind: 'network',
      message: 'No se configuró NEXT_PUBLIC_API_URL: no se sabe dónde está la API',
    });
  }

  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has('accept')) requestHeaders.set('accept', 'application/json');
  // Un cuerpo de texto (JSON.stringify) se envía como JSON si no se indicó otro tipo.
  if (typeof rest.body === 'string' && !requestHeaders.has('content-type')) {
    requestHeaders.set('content-type', 'application/json');
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;

  /** Traduce un fallo de `fetch` o de la lectura del cuerpo a un error con significado. */
  const transportError = (error: unknown): unknown => {
    // Cancelación pedida por quien llama: no es un fallo de la API.
    if (callerSignal?.aborted) return error;
    if (timeoutSignal.aborted) {
      return new ApiError(0, null, {
        kind: 'timeout',
        message: `La API no respondió en ${Math.round(timeoutMs / 1000)} s`,
        cause: error,
      });
    }
    return new ApiError(0, null, {
      kind: 'network',
      message: 'No se pudo conectar con la API',
      cause: error,
    });
  };

  let response: Response;
  try {
    response = await fetch(`${base}${API_PREFIX}${path}${buildQueryString(query)}`, {
      ...rest,
      headers: requestHeaders,
      signal,
    });
  } catch (error) {
    throw transportError(error);
  }

  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // El cuerpo no es JSON (por ejemplo, el HTML de un proxy): se queda sin cuerpo.
    }
    throw new ApiError(response.status, isApiErrorBody(body) ? body : null);
  }

  // 204 No Content (por ejemplo, un DELETE): no hay cuerpo que leer.
  if (response.status === 204) return undefined as T;

  try {
    return (await response.json()) as T;
  } catch (error) {
    if (callerSignal?.aborted || timeoutSignal.aborted) throw transportError(error);
    throw new ApiError(response.status, null, {
      kind: 'invalid-response',
      message: 'La API devolvió una respuesta que no es JSON válido',
      cause: error,
    });
  }
}
