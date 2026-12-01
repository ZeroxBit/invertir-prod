import type { MarketDataErrorCode } from '../errors';

/** Indica si un valor es un objeto "plano" (no `null` ni arreglo). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Interpreta un cuerpo JSON; `undefined` si no lo es. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Asigna un código de `MarketDataError` a un estado HTTP (o al `code` del cuerpo de error). */
export function codeForStatus(status: number): MarketDataErrorCode {
  switch (status) {
    case 429:
      return 'rate_limit';
    case 401:
      return 'auth';
    case 403:
      return 'plan';
    case 404:
      return 'not_found';
    case 400:
      return 'bad_request';
    default:
      return 'provider';
  }
}

/** Indica si una excepción de `fetch` es un tiempo de espera agotado o una señal abortada. */
export function isTimeoutError(error: unknown): boolean {
  const name =
    error instanceof Error ? error.name : isRecord(error) ? (error as { name?: unknown }).name : '';
  return name === 'TimeoutError' || name === 'AbortError';
}

/** Convierte un valor numérico de una API (cadena o número) a `number`; `undefined` si no es válido. */
export function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
