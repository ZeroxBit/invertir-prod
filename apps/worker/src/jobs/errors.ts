import { MarketDataError, type MarketDataErrorCode } from '@invertir/market-data';
import { UnrecoverableError } from 'bullmq';

import { redactSecrets } from '../common/redact';

/**
 * Códigos que nunca se reintentan: repetir la petición no cambiaría nada (o gastaría créditos para
 * nada). `budget_exhausted` se recupera solo a las 00:00 UTC, con la siguiente ejecución programada.
 */
export const UNRECOVERABLE_CODES: ReadonlySet<MarketDataErrorCode> = new Set([
  'budget_exhausted',
  'plan',
  'auth',
  'bad_request',
]);

/**
 * Códigos que paran el job en seco aunque queden símbolos: el resto de peticiones fallaría igual
 * (sin cupo, o con una clave inválida que además conviene no insistir).
 */
const ABORT_CODES: ReadonlySet<MarketDataErrorCode> = new Set(['budget_exhausted', 'auth']);

/**
 * Qué hacer con un fallo de un símbolo dentro de un job:
 *
 * - `abort`: parar el job ya y no reintentarlo (`budget_exhausted`, `auth`).
 * - `retry`: es transitorio (límite por minuto, red, 5xx, o un error que no es del proveedor, como
 *   una caída de la BD): se registra y el job se reintenta si ningún símbolo salió bien.
 * - `skip`: es propio del símbolo y no se arregla reintentando (`not_found`, `plan`,
 *   `bad_request`...): se registra y se sigue con los demás.
 */
export type ErrorAction = 'abort' | 'retry' | 'skip';

export function classifyError(error: unknown): ErrorAction {
  if (error instanceof UnrecoverableError) return 'abort';
  if (error instanceof MarketDataError) {
    if (ABORT_CODES.has(error.code)) return 'abort';
    if (UNRECOVERABLE_CODES.has(error.code) || !error.retryable) return 'skip';
    return 'retry';
  }
  return 'retry';
}

/** `true` si el proveedor rechazó la petición por el límite de frecuencia (`rate_limit`). */
export function isRateLimit(error: unknown): boolean {
  return error instanceof MarketDataError && error.code === 'rate_limit';
}

/**
 * `true` si el fallo es del símbolo y por tanto cuenta para el freno de reintentos
 * ({@link HistoryRetryGuard}). No cuentan los que no son culpa del símbolo y se arreglan solos:
 * `abort` (cupo diario agotado, clave inválida) y `rate_limit` (el límite de frecuencia se alcanzó
 * por las peticiones de otros símbolos). Si contaran, tres arranques con la cuota justa dejarían sin
 * datos 24 h a símbolos que ni siquiera se llegaron a pedir.
 */
export function blamesSymbol(error: unknown): boolean {
  return classifyError(error) !== 'abort' && !isRateLimit(error);
}

/**
 * Texto de un error apto para el log: sin claves ni credenciales de URL. Los `MarketDataError` ya
 * traen un mensaje sin secretos; del resto se limpia el mensaje por si acaso.
 */
export function describeError(error: unknown): string {
  if (error instanceof MarketDataError) {
    return `${error.code}: ${redactSecrets(error.message)}`;
  }
  if (error instanceof Error) {
    // Algunos errores de red (ECONNREFUSED en ioredis) llegan con el mensaje vacío: el código dice más.
    const detail = redactSecrets(error.message) || errorCode(error);
    return (detail ? `${error.name}: ${detail}` : error.name).slice(0, 500);
  }
  return 'error desconocido';
}

/** Código de un error de sistema (`ECONNREFUSED`...), también dentro de un `AggregateError`. */
function errorCode(error: Error): string {
  const direct = (error as NodeJS.ErrnoException).code;
  if (typeof direct === 'string') return direct;
  const nested = (error as { errors?: unknown }).errors;
  if (Array.isArray(nested)) {
    for (const item of nested) {
      const code = (item as NodeJS.ErrnoException | undefined)?.code;
      if (typeof code === 'string') return code;
    }
  }
  return '';
}

/**
 * Error que se entrega a BullMQ para decidir si el job se reintenta:
 *
 * - `MarketDataError` con `budget_exhausted`, `plan`, `auth` o `bad_request` (o cualquier otro no
 *   reintentable) se convierte en `UnrecoverableError`: BullMQ lo marca como fallido sin reintentos.
 * - Un `MarketDataError` reintentable y cualquier otro error se devuelven tal cual: BullMQ
 *   reintenta (3 intentos, con backoff exponencial desde 30 s).
 *
 * El mensaje del error resultante no contiene secretos.
 */
export function toJobError(error: unknown): Error {
  if (error instanceof UnrecoverableError) return error;
  if (error instanceof MarketDataError) {
    if (UNRECOVERABLE_CODES.has(error.code) || !error.retryable) {
      return new UnrecoverableError(describeError(error));
    }
    return new Error(describeError(error), { cause: error });
  }
  if (error instanceof Error) return new Error(describeError(error), { cause: error });
  return new Error(describeError(error));
}
