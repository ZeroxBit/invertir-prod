import type { FundamentalsErrorCode } from '../errors';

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

/** Asigna un código de `FundamentalsError` a un estado HTTP. */
export function codeForStatus(status: number): FundamentalsErrorCode {
  switch (status) {
    case 429:
      return 'rate_limit';
    case 401:
    case 403:
      return 'auth';
    case 400:
    case 404:
    case 422:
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

/** Devuelve el texto si es una cadena no vacía (sin espacios sobrantes); si no, `undefined`. */
export function toText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/**
 * Oculta cada uno de los `secrets` en un texto que vaya a un mensaje de error. Ignora los secretos
 * vacíos. Se aplica también a la versión codificada para URL de cada secreto.
 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret === '') continue;
    for (const variant of new Set([secret, encodeURIComponent(secret)])) {
      result = result.split(variant).join('[oculto]');
    }
  }
  return result;
}

/** Interpreta la cabecera `Retry-After` (segundos o fecha HTTP) como milisegundos de espera. */
export function parseRetryAfterMs(
  value: string | null | undefined,
  nowMs: number,
): number | undefined {
  if (value === null || value === undefined || value.trim() === '') return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - nowMs);
}
