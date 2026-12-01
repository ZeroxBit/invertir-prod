/**
 * Códigos de error de los proveedores de datos de mercado.
 *
 * - `rate_limit`: se superó el límite de créditos por minuto (se puede reintentar).
 * - `budget_exhausted`: se agotó el cupo diario de créditos (no se puede reintentar hasta las
 *   00:00 UTC).
 * - `auth`: la clave de API falta o no es válida.
 * - `plan`: el plan contratado no incluye el dato pedido.
 * - `not_found`: el símbolo o el recurso no existe.
 * - `bad_request`: parámetros inválidos.
 * - `network`: fallo de red o tiempo de espera agotado (se puede reintentar).
 * - `provider`: cualquier otro error del proveedor (respuesta inesperada, error 5xx...).
 */
export type MarketDataErrorCode =
  | 'rate_limit'
  | 'budget_exhausted'
  | 'auth'
  | 'plan'
  | 'not_found'
  | 'bad_request'
  | 'network'
  | 'provider';

/** Opciones de {@link MarketDataError}. */
export interface MarketDataErrorOptions {
  /** Si el error es transitorio y tiene sentido reintentar. Por defecto depende del código. */
  retryable?: boolean;
  /** Código de estado HTTP de la respuesta, si lo hubo. */
  status?: number;
}

/** Códigos que se consideran reintentables salvo que se indique lo contrario. */
const RETRYABLE_BY_DEFAULT: ReadonlySet<MarketDataErrorCode> = new Set(['rate_limit', 'network']);

/**
 * Error de un proveedor de datos de mercado.
 *
 * Los mensajes nunca incluyen la clave de API ni cabeceras de la petición.
 */
export class MarketDataError extends Error {
  /** Categoría del error. */
  readonly code: MarketDataErrorCode;
  /** Indica si reintentar más tarde puede tener éxito (con espera o backoff). */
  readonly retryable: boolean;
  /** Código de estado HTTP asociado, si lo hay. */
  readonly status?: number;

  constructor(code: MarketDataErrorCode, message: string, options: MarketDataErrorOptions = {}) {
    super(message);
    this.name = 'MarketDataError';
    this.code = code;
    this.retryable = options.retryable ?? RETRYABLE_BY_DEFAULT.has(code);
    if (options.status !== undefined) this.status = options.status;
  }
}

/** Comprueba si un valor desconocido es un {@link MarketDataError}. */
export function isMarketDataError(value: unknown): value is MarketDataError {
  return value instanceof MarketDataError;
}
