import type { WorkerHealth } from '@invertir/shared';

/**
 * Clave de Redis en la que el worker escribe su latido (la hora ISO, cada 30 s). Es `HEARTBEAT_KEY`
 * de `apps/worker/src/constants.ts`: si allí cambia, tiene que cambiar aquí.
 */
export const WORKER_HEARTBEAT_KEY = 'worker:heartbeat';

/**
 * Antigüedad máxima de un latido para dar al worker por en marcha: la vida de la clave en Redis
 * (`HEARTBEAT_TTL_SECONDS` de `apps/worker/src/constants.ts`, 120 s). Un latido más viejo es de un
 * worker que ya no late, aunque la clave siga ahí.
 */
export const WORKER_HEARTBEAT_MAX_AGE_MS = 120_000;

/** Tiempo máximo que se espera a leer el latido; pasado, el estado del worker es `unknown`. */
export const WORKER_HEARTBEAT_READ_TIMEOUT_MS = 2000;

/** Lo que `GET /health` dice cuando no se puede leer el latido (Redis caído, con error o sin responder). */
export const WORKER_UNKNOWN: WorkerHealth = Object.freeze({
  status: 'unknown',
  lastHeartbeat: null,
});

/** `AAAA-MM-DDThh:mm:ss` con milisegundos opcionales y `Z`: lo que escribe `Date.prototype.toISOString`. */
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/**
 * Fecha (en milisegundos) de un latido, o `null` si el texto no es una fecha ISO 8601 en UTC válida.
 * Es estricto a propósito: `new Date('5')` es una fecha válida para JavaScript, y `2026-02-31` pasa al
 * 3 de marzo; ninguna de las dos es un latido.
 */
export function parseHeartbeat(value: string): number | null {
  if (!ISO_UTC.test(value)) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  // Los días que no existen (31 de febrero) se desbordan al mes siguiente: no coincide el prefijo.
  return new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? time : null;
}

/**
 * Estado del worker según el valor de `worker:heartbeat` (`null` si la clave no existe) y la hora
 * actual en milisegundos:
 *
 * - `up`: hay una fecha válida de, como mucho, {@link WORKER_HEARTBEAT_MAX_AGE_MS} de antigüedad.
 * - `down`: no hay clave, el valor no es una fecha válida o el latido es más viejo. Un latido
 *   «del futuro» por más de ese margen tampoco es creíble (un reloj roto o un valor escrito a mano).
 *
 * `lastHeartbeat` es la fecha leída en ISO 8601, o `null` si no hay clave o no es una fecha.
 */
export function classifyHeartbeat(value: string | null, nowMs: number): WorkerHealth {
  const time = value === null ? null : parseHeartbeat(value);
  if (time === null) return { status: 'down', lastHeartbeat: null };
  const lastHeartbeat = new Date(time).toISOString();
  const age = nowMs - time;
  const fresh = Math.abs(age) <= WORKER_HEARTBEAT_MAX_AGE_MS;
  return { status: fresh ? 'up' : 'down', lastHeartbeat };
}
