import type { NewsLoadState, NewsStatus } from '@invertir/shared';

import type { NewsFeedRow, NewsStatusRow } from './news.types';

const MINUTE_MS = 60_000;

/**
 * Una solicitud de carga pendiente de menos de este tiempo no se repite (ni la escritura ni el
 * aviso): el worker la está atendiendo o la va a atender en su próximo repaso. También es el tiempo
 * durante el que la respuesta dice `refreshing`.
 */
export const NEWS_REQUEST_DEDUP_MS = 2 * MINUTE_MS;

/** Orden en que decide el estado de varias categorías: el primero que aparezca manda. */
const FEED_STATE_PRIORITY: readonly NewsStatus[] = [
  'ready',
  'loading',
  'error',
  'unavailable',
  'pending',
];

/** El motivo solo se enseña en los estados que lo llevan (ver `NewsLoadState.message`). */
function visibleMessage(status: NewsStatus, message: string | null): string | null {
  return status === 'error' || status === 'unavailable' ? message : null;
}

/** La más reciente de varias fechas, en ISO 8601, o `null` si no hay ninguna. */
function latestIso(dates: readonly (Date | null)[]): string | null {
  const present = dates.filter((date): date is Date => date !== null);
  if (present.length === 0) return null;
  return new Date(Math.max(...present.map((date) => date.getTime()))).toISOString();
}

/**
 * Resume el estado de la descarga de varias categorías generales (las filas de `news_feeds` de las
 * categorías que muestra una respuesta, en el orden en que se pidieron):
 *
 * - Sin filas: `pending`.
 * - Si alguna está `ready`: `ready`. Si no, `loading`, luego `error`, luego `unavailable` y, por
 *   último, `pending`. Entre varias del mismo estado manda la primera.
 * - `message`: el de la categoría que decide el estado, y solo en `error` y `unavailable` (el
 *   contrato lo reserva para ellos); `null` en el resto.
 * - `updatedAt`: la descarga correcta (`fetched_at`) más reciente de TODAS las filas, sea cual sea su
 *   estado.
 * - `refreshing`: alguna categoría está `loading`.
 */
export function summarizeFeedState(rows: readonly NewsFeedRow[]): NewsLoadState {
  const updatedAt = latestIso(rows.map((row) => row.fetchedAt));
  const refreshing = rows.some((row) => row.status === 'loading');

  for (const status of FEED_STATE_PRIORITY) {
    const deciding = rows.find((row) => row.status === status);
    if (deciding !== undefined) {
      return { status, message: visibleMessage(status, deciding.message), updatedAt, refreshing };
    }
  }
  return { status: 'pending', message: null, updatedAt, refreshing };
}

/**
 * ¿Hay una solicitud de carga pendiente? Sí si el worker no la ha atendido todavía
 * (`requested_at IS NOT NULL`: el worker lo pone a `null` al terminar, sea cual sea el resultado) y
 * se pidió hace MENOS de 2 minutos; a los 2 minutos exactos ya no cuenta.
 */
export function hasRecentRequest(row: Pick<NewsStatusRow, 'requestedAt'>, now: Date): boolean {
  return (
    row.requestedAt !== null && now.getTime() - row.requestedAt.getTime() < NEWS_REQUEST_DEDUP_MS
  );
}

/**
 * Estado de la descarga de las noticias de un valor (la fila de `news_status`). Sin fila: `pending`.
 * `refreshing` es `true` si el worker está descargando (`loading`) o hay una solicitud pendiente de
 * menos de 2 minutos. `updatedAt` es la última descarga correcta (`fetched_at`).
 */
export function summarizeStatusState(row: NewsStatusRow | null, now: Date): NewsLoadState {
  if (row === null) return { status: 'pending', message: null, updatedAt: null, refreshing: false };
  return {
    status: row.status,
    message: visibleMessage(row.status, row.message),
    updatedAt: row.fetchedAt === null ? null : row.fetchedAt.toISOString(),
    refreshing: row.status === 'loading' || hasRecentRequest(row, now),
  };
}
