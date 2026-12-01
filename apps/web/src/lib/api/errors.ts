import type { ApiErrorBody } from '@invertir/shared';

/**
 * Tipo de fallo de una petición a la API:
 *
 * - `http`: la API respondió con un estado de error (4xx o 5xx); `body` trae el cuerpo si era válido.
 * - `network`: no hubo respuesta (API caída, sin red o sin `NEXT_PUBLIC_API_URL`); `status` es 0.
 * - `timeout`: se agotó el tiempo de espera; `status` es 0.
 * - `invalid-response`: la API respondió con éxito pero el cuerpo no es JSON válido.
 */
export type ApiErrorKind = 'http' | 'network' | 'timeout' | 'invalid-response';

export interface ApiErrorOptions {
  kind?: ApiErrorKind;
  /** Mensaje en español; si falta se deduce del cuerpo de la API o del estado HTTP. */
  message?: string;
  cause?: unknown;
}

/** Texto legible del error: el `message` de la API (si es una lista, unida) o el estado HTTP. */
export function describeApiError(status: number, body: ApiErrorBody | null): string {
  const message = body?.message;
  if (Array.isArray(message) && message.length > 0) return message.join('. ');
  if (typeof message === 'string' && message.trim() !== '') return message;
  return `La API respondió con el estado ${status}`;
}

/** Error de una petición a la API. Lo lanzan todas las funciones de `@/lib/api`. */
export class ApiError extends Error {
  /** Código HTTP, o 0 si no hubo respuesta (red o tiempo agotado). */
  readonly status: number;
  /** Cuerpo de error de la API (`ApiErrorBody`), o `null` si no lo hubo o no era válido. */
  readonly body: ApiErrorBody | null;
  readonly kind: ApiErrorKind;

  constructor(status: number, body: ApiErrorBody | null = null, options: ApiErrorOptions = {}) {
    super(options.message ?? describeApiError(status, body), { cause: options.cause });
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    this.kind = options.kind ?? (status === 0 ? 'network' : 'http');
  }

  /** `true` si la API respondió 404 (por ejemplo, un instrumento que no existe). */
  get isNotFound(): boolean {
    return this.status === 404;
  }
}

/** Comprueba si un error es un {@link ApiError}, opcionalmente con un estado HTTP concreto. */
export function isApiError(error: unknown, status?: number): error is ApiError {
  return error instanceof ApiError && (status === undefined || error.status === status);
}

/** Comprueba si un error es el aborto de una petición hecha con un `AbortSignal` propio. */
export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** Valida de forma laxa que un valor desconocido tenga la forma de {@link ApiErrorBody}. */
export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null) return false;
  const { statusCode, message } = value as Partial<ApiErrorBody>;
  const validMessage =
    typeof message === 'string' ||
    (Array.isArray(message) && message.every((item) => typeof item === 'string'));
  return typeof statusCode === 'number' && validMessage;
}
