import {
  FUNDAMENTALS_STALE_DAYS,
  type FundamentalsRequestReason,
  type FundamentalsStatus,
} from '@invertir/shared';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Si ya hay una solicitud pendiente de menos de este tiempo, no se repite ni la escritura ni el
 * aviso: el worker la está atendiendo (o la va a atender en su próximo repaso).
 */
export const REQUEST_DEDUP_MS = 2 * MINUTE_MS;

/** Tras este tiempo en `error`, se vuelve a pedir la carga. */
export const ERROR_RETRY_MS = HOUR_MS;

/** Tras este tiempo en `unavailable`, se vuelve a pedir la carga (la empresa pudo empezar a presentar informes). */
export const UNAVAILABLE_RETRY_MS = 30 * DAY_MS;

/** Edad a partir de la cual unos datos `ready` se consideran viejos y se piden de nuevo. */
export const STALE_MS = FUNDAMENTALS_STALE_DAYS * DAY_MS;

/** Lo que la política necesita saber de la fila de `fundamentals_status`. */
export interface StatusSnapshot {
  status: FundamentalsStatus;
  /** Cuándo se pidió la última carga. */
  requestedAt: Date | null;
  /** Cuándo cargó el worker los estados de la SEC por última vez. */
  secFetchedAt: Date | null;
  /** Última vez que el worker escribió el estado (el `updated_at` de la fila). */
  updatedAt: Date;
}

/**
 * ¿Hay una solicitud pendiente? Sí si se pidió una carga (`requested_at`) y el worker todavía no ha
 * cargado nada desde entonces: `requested_at IS NOT NULL AND (sec_fetched_at IS NULL OR requested_at >
 * sec_fetched_at)`. Es la misma definición que usa el worker.
 */
export function hasPendingRequest(
  status: Pick<StatusSnapshot, 'requestedAt' | 'secFetchedAt'>,
): boolean {
  const { requestedAt, secFetchedAt } = status;
  return requestedAt !== null && (secFetchedAt === null || requestedAt > secFetchedAt);
}

/**
 * Decide si hay que pedir al worker que cargue los fundamentales de una acción y por qué.
 *
 * - Sin fila: se pide (`missing`).
 * - Con una solicitud pendiente de MENOS de 2 minutos: no se repite, sea cual sea el estado.
 * - `pending`: se pide (`missing`); no hay datos y la solicitud anterior se perdió o ya pasó el plazo.
 * - `loading`: no se pide; el worker está en ello.
 * - `ready`: se pide (`stale`) si `sec_fetched_at` tiene MÁS de `FUNDAMENTALS_STALE_DAYS` días (o no
 *   consta); entonces conserva el estado `ready` y sigue sirviendo los datos que hay.
 * - `error`: se pide (`missing`) si el último error tiene MÁS de 1 hora.
 * - `unavailable`: se pide (`missing`) si lleva MÁS de 30 días así.
 *
 * La antigüedad de `error` y `unavailable` es la del `updated_at` de la fila, que escribe el worker
 * al fijar ese estado. Un tiempo EXACTAMENTE igual al límite todavía no lo supera.
 *
 * @returns El motivo, o `null` si no hay que pedir nada.
 */
export function decideRequest(
  status: StatusSnapshot | null,
  now: Date,
): FundamentalsRequestReason | null {
  if (status === null) return 'missing';

  if (
    hasPendingRequest(status) &&
    status.requestedAt !== null &&
    now.getTime() - status.requestedAt.getTime() < REQUEST_DEDUP_MS
  ) {
    return null;
  }

  switch (status.status) {
    case 'loading':
      return null;
    case 'pending':
      return 'missing';
    case 'ready':
      return status.secFetchedAt === null ||
        now.getTime() - status.secFetchedAt.getTime() > STALE_MS
        ? 'stale'
        : null;
    case 'error':
      return now.getTime() - status.updatedAt.getTime() > ERROR_RETRY_MS ? 'missing' : null;
    case 'unavailable':
      return now.getTime() - status.updatedAt.getTime() > UNAVAILABLE_RETRY_MS ? 'missing' : null;
  }
}
