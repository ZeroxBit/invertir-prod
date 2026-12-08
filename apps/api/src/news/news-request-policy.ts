import { NEWS_STALE_MINUTES } from '@invertir/shared';

import { NEWS_REQUEST_DEDUP_MS, hasRecentRequest } from './news-state';
import type { NewsStatusRow } from './news.types';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Tras este tiempo en `error`, se vuelve a pedir la descarga. */
export const NEWS_ERROR_RETRY_MS = NEWS_REQUEST_DEDUP_MS;

/** Tras este tiempo en `unavailable`, se vuelve a pedir la descarga. */
export const NEWS_UNAVAILABLE_RETRY_MS = DAY_MS;

/**
 * Un `loading` sin solicitud pendiente (el worker ya contestó) y sin cambios desde hace este tiempo
 * se da por colgado (el worker se cayó a mitad): se vuelve a pedir.
 */
export const NEWS_LOADING_STUCK_MS = 10 * MINUTE_MS;

/** Edad a partir de la cual unas noticias `ready` se consideran viejas y se piden de nuevo. */
export const NEWS_STALE_MS = NEWS_STALE_MINUTES * MINUTE_MS;

/**
 * Decide si hay que pedir al worker que descargue las noticias de un valor. La fila es la de
 * `news_status` (o `null` si nunca se ha pedido). Un tiempo EXACTAMENTE igual a un límite todavía no
 * lo supera.
 *
 * - Sin fila: se pide.
 * - Con una solicitud pendiente (`requested_at` no nulo) de MENOS de 2 minutos: no se repite, sea
 *   cual sea el estado.
 * - `loading`: no, el worker está en ello; salvo que no haya solicitud pendiente (`requested_at` nulo)
 *   y `updated_at` tenga MÁS de 10 minutos: el worker se habrá caído.
 * - `pending`: se pide.
 * - `ready`: se pide si `fetched_at` no consta o tiene MÁS de `NEWS_STALE_MINUTES` minutos; mientras
 *   tanto se sirven las noticias que hay.
 * - `error`: se pide si `updated_at` tiene MÁS de 2 minutos.
 * - `unavailable`: se pide si `updated_at` tiene MÁS de 1 día.
 */
export function decideNewsRequest(row: NewsStatusRow | null, now: Date): boolean {
  if (row === null) return true;
  if (hasRecentRequest(row, now)) return false;

  const sinceUpdate = now.getTime() - row.updatedAt.getTime();
  switch (row.status) {
    case 'loading':
      return row.requestedAt === null && sinceUpdate > NEWS_LOADING_STUCK_MS;
    case 'pending':
      return true;
    case 'ready':
      return row.fetchedAt === null || now.getTime() - row.fetchedAt.getTime() > NEWS_STALE_MS;
    case 'error':
      return sinceUpdate > NEWS_ERROR_RETRY_MS;
    case 'unavailable':
      return sinceUpdate > NEWS_UNAVAILABLE_RETRY_MS;
  }
}
