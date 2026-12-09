import { isFundamentalsError } from '@invertir/fundamentals';

import { isRetryable } from '../finnhub/errors';

/**
 * Mensajes (en español, aptos para el usuario) que el worker deja en `earnings_calendar_sync.message`.
 * Ninguno incluye el texto del error original (podría traer rutas, cabeceras o datos de la petición)
 * ni la clave de Finnhub.
 */

/**
 * No hay `FINNHUB_API_KEY`. Es el texto que identifica este motivo: al arrancar CON clave, lo que
 * quedó `unavailable` con exactamente este mensaje (y solo eso) vuelve a `pending`.
 */
export const MSG_NO_KEY =
  'El calendario de resultados no está disponible porque falta la clave FINNHUB_API_KEY en el ' +
  'archivo .env. Añádela y reinicia la aplicación.';

/** Finnhub no da el calendario con el plan contratado (`plan`, un 403) o rechazó la petición (`bad_request`). */
export const MSG_NO_PLAN = 'Finnhub no da el calendario de resultados con este plan.';

/** Finnhub rechazó la clave (`auth`). */
export const MSG_AUTH =
  'La clave de Finnhub no es válida. Revisa FINNHUB_API_KEY en el archivo .env y reinicia la aplicación.';

/** Cualquier otro fallo de la fuente, de la red o de la BD, agotados los reintentos. */
export const MSG_GENERIC =
  'No se pudo descargar el calendario de resultados por ahora. Se volverá a intentar más tarde.';

/** Resultado de un fallo definitivo: el estado en que queda y el mensaje para el usuario. */
export interface FinalFailure {
  status: 'unavailable' | 'error';
  message: string;
}

/**
 * Cómo queda el calendario tras un fallo DEFINITIVO (no reintentable, o reintentos agotados):
 *
 * - `plan` y `bad_request`: `unavailable`, porque repetirlo no lo arregla;
 * - `auth` (y `config`): `error`, con un mensaje que dice que la clave no es válida;
 * - el resto: `error`, con un mensaje genérico.
 *
 * Nunca incluye el texto del error original.
 */
export function finalFailureFor(error: unknown): FinalFailure {
  if (isFundamentalsError(error)) {
    if (error.code === 'plan' || error.code === 'bad_request') {
      return { status: 'unavailable', message: MSG_NO_PLAN };
    }
    if (error.code === 'auth' || error.code === 'config') {
      return { status: 'error', message: MSG_AUTH };
    }
  }
  return { status: 'error', message: MSG_GENERIC };
}

export { isRetryable };
