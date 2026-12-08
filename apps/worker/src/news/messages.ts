import { isFundamentalsError } from '@invertir/fundamentals';

/**
 * Mensajes (en español, aptos para el usuario) que el worker deja en `news_feeds.message` y
 * `news_status.message`. Ninguno incluye el texto del error original (podría traer rutas, cabeceras o
 * datos de la petición) ni la clave de Finnhub.
 */

/**
 * No hay `FINNHUB_API_KEY`. Es el texto que identifica este motivo: al arrancar CON clave, lo que
 * quedó `unavailable` con exactamente este mensaje (y solo eso) vuelve a `pending`.
 */
export const MSG_NO_KEY =
  'Las noticias no están disponibles porque falta la clave FINNHUB_API_KEY en el archivo .env. ' +
  'Añádela y reinicia la aplicación.';

/** Finnhub no da noticias de este valor con el plan gratuito (`plan`, un 403). */
export const MSG_NO_PLAN = 'Finnhub no da noticias de este valor con el plan gratuito.';

/** Finnhub rechazó la petición por no ser válida para este valor (`bad_request`). */
export const MSG_BAD_REQUEST = 'Finnhub no da noticias de este valor.';

/** Finnhub no da noticias de una categoría general con el plan gratuito. */
export const MSG_NO_PLAN_CATEGORY =
  'Finnhub no da noticias de esta categoría con el plan gratuito.';

/** El valor no tiene noticias propias en Finnhub (cripto, divisas, índices o valores de Europa). */
export const MSG_NO_COMPANY_NEWS = 'Este valor no tiene noticias propias en Finnhub.';

/** Finnhub rechazó la clave (`auth`). */
export const MSG_AUTH =
  'La clave de Finnhub no es válida. Revisa FINNHUB_API_KEY en el archivo .env y reinicia la aplicación.';

/** Cualquier otro fallo de la fuente, de la red o de la BD, agotados los reintentos. */
export const MSG_GENERIC =
  'No se pudieron descargar las noticias por ahora. Se volverá a intentar más tarde.';

/** Resultado de un fallo definitivo: el estado en que queda y el mensaje para el usuario. */
export interface FinalFailure {
  status: 'unavailable' | 'error';
  message: string;
}

/**
 * Cómo queda lo que no se pudo descargar tras un fallo DEFINITIVO (no reintentable, o reintentos
 * agotados):
 *
 * - `plan` y `bad_request`: `unavailable`, porque repetirlo no lo arregla;
 * - `auth` (y `config`): `error`, con un mensaje que dice que la clave no es válida;
 * - el resto: `error`, con un mensaje genérico.
 *
 * Nunca incluye el texto del error original.
 *
 * @param forFeed `true` para una categoría general (el mensaje de `plan` no habla de «este valor»).
 */
export function finalFailureFor(error: unknown, forFeed = false): FinalFailure {
  if (isFundamentalsError(error)) {
    if (error.code === 'plan') {
      return {
        status: 'unavailable',
        message: forFeed ? MSG_NO_PLAN_CATEGORY : MSG_NO_PLAN,
      };
    }
    if (error.code === 'bad_request') {
      return {
        status: 'unavailable',
        message: forFeed ? MSG_NO_PLAN_CATEGORY : MSG_BAD_REQUEST,
      };
    }
    if (error.code === 'auth' || error.code === 'config') {
      return { status: 'error', message: MSG_AUTH };
    }
  }
  return { status: 'error', message: MSG_GENERIC };
}

/**
 * ¿Merece la pena reintentar? Los errores de Finnhub dicen si son transitorios; cualquier otro (la
 * BD, un fallo inesperado) se trata como reintentable.
 */
export function isRetryable(error: unknown): boolean {
  return isFundamentalsError(error) ? error.retryable : true;
}
