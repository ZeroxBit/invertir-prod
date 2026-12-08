import { isFundamentalsError } from '@invertir/fundamentals';

/**
 * Mensajes (en español, aptos para el usuario) que el worker deja en `fundamentals_status.message`.
 * Ninguno incluye datos de la configuración: el `SEC_USER_AGENT` lleva un correo personal.
 */

/** No hay `SEC_USER_AGENT`: sin él la SEC no admite peticiones. */
export const MSG_NOT_CONFIGURED =
  'Los datos fundamentales no están configurados (falta SEC_USER_AGENT)';

/** La SEC no conoce el ticker. */
export const MSG_NOT_IN_SEC = 'La SEC no tiene informes de esta empresa';

/** Solo las acciones presentan estados financieros. */
export const MSG_NOT_STOCK = 'Solo las acciones tienen datos fundamentales';

/** La SEC rechazó la identificación. */
export const MSG_AUTH = 'La SEC rechazó la identificación del servicio. Revisa SEC_USER_AGENT';

/** La SEC limitó las peticiones y se agotaron los reintentos. */
export const MSG_RATE_LIMIT = 'La SEC limitó las peticiones. Inténtalo de nuevo en unos minutos';

/** Cualquier otro fallo de la fuente o de la red. */
export const MSG_GENERIC =
  'No se pudieron cargar los datos de la SEC por ahora. Inténtalo de nuevo más tarde';

/**
 * Mensaje para el usuario de un error al cargar los datos de la SEC. Nunca contiene el texto del
 * error original (podría traer rutas, cabeceras o datos de la petición).
 */
export function userMessageFor(error: unknown): string {
  if (isFundamentalsError(error)) {
    if (error.code === 'auth' || error.code === 'config') return MSG_AUTH;
    if (error.code === 'rate_limit') return MSG_RATE_LIMIT;
  }
  return MSG_GENERIC;
}

/**
 * ¿Merece la pena reintentar el job? Los errores de las fuentes dicen si son transitorios; cualquier
 * otro (la BD, un fallo inesperado) se trata como reintentable.
 */
export function isRetryable(error: unknown): boolean {
  return isFundamentalsError(error) ? error.retryable : true;
}
