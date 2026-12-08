/**
 * Códigos de error de las fuentes de fundamentales (SEC y Finnhub).
 *
 * - `config`: falta un dato de configuración obligatorio (por ejemplo, `SEC_USER_AGENT`).
 * - `rate_limit`: la fuente respondió 429 y se agotaron los reintentos (se puede reintentar más tarde).
 * - `auth`: la fuente rechazó la identificación (clave inválida o `User-Agent` no aceptado).
 * - `plan`: el plan contratado no incluye el dato pedido.
 * - `bad_request`: parámetros inválidos.
 * - `network`: fallo de red o tiempo de espera agotado (se puede reintentar).
 * - `provider`: cualquier otro error de la fuente (respuesta inesperada, error 5xx...).
 */
export type FundamentalsErrorCode =
  'config' | 'rate_limit' | 'auth' | 'plan' | 'bad_request' | 'network' | 'provider';

/** Opciones de {@link FundamentalsError}. */
export interface FundamentalsErrorOptions {
  /** Si el error es transitorio y tiene sentido reintentar. Por defecto depende del código. */
  retryable?: boolean;
  /** Código de estado HTTP de la respuesta, si lo hubo. */
  status?: number;
}

/** Códigos que se consideran reintentables salvo que se indique lo contrario. */
const RETRYABLE_BY_DEFAULT: ReadonlySet<FundamentalsErrorCode> = new Set(['rate_limit', 'network']);

/**
 * Error de una fuente de fundamentales.
 *
 * Los mensajes nunca incluyen la clave de API, el `User-Agent` (contiene un correo personal) ni
 * cabeceras de la petición.
 */
export class FundamentalsError extends Error {
  /** Categoría del error. */
  readonly code: FundamentalsErrorCode;
  /** Indica si reintentar más tarde puede tener éxito (con espera o backoff). */
  readonly retryable: boolean;
  /** Código de estado HTTP asociado, si lo hay. */
  readonly status?: number;

  constructor(
    code: FundamentalsErrorCode,
    message: string,
    options: FundamentalsErrorOptions = {},
  ) {
    super(message);
    this.name = 'FundamentalsError';
    this.code = code;
    this.retryable = options.retryable ?? RETRYABLE_BY_DEFAULT.has(code);
    if (options.status !== undefined) this.status = options.status;
  }
}

/** Comprueba si un valor desconocido es un {@link FundamentalsError}. */
export function isFundamentalsError(value: unknown): value is FundamentalsError {
  return value instanceof FundamentalsError;
}
