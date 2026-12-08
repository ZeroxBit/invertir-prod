import { decodeCursor, encodeCursor } from '../common/cursor';
import type { NewsPosition } from './news.types';

/** Mayor `published_at` admitido en un cursor: el último instante del año 9999. */
const MAX_TIMESTAMP_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/** Mayor `id` de una noticia (la columna es un `INTEGER` de 32 bits). */
const MAX_ARTICLE_ID = 2_147_483_647;

/**
 * Comprueba, de forma estricta, que un valor es la posición de un cursor de noticias: un objeto con
 * EXACTAMENTE `t` (milisegundos desde 1970, entre 0 y el fin del año 9999) e `i` (un `id` entero
 * positivo de 32 bits), sin nada más.
 */
export function isNewsPosition(value: unknown): value is NewsPosition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== 'i' || keys[1] !== 't') return false;
  const { t, i } = value as { t: unknown; i: unknown };
  return (
    typeof t === 'number' &&
    Number.isSafeInteger(t) &&
    t >= 0 &&
    t <= MAX_TIMESTAMP_MS &&
    typeof i === 'number' &&
    Number.isSafeInteger(i) &&
    i >= 1 &&
    i <= MAX_ARTICLE_ID
  );
}

/**
 * Cursor de la página siguiente: la posición de la ÚLTIMA noticia de la página (fecha en
 * milisegundos e `id`). Como el orden es `published_at DESC, id DESC`, la página siguiente son las
 * noticias estrictamente posteriores a esa posición en ese orden: ninguna se salta ni se repite
 * aunque varias compartan la misma hora o entren noticias nuevas entre medias.
 */
export function encodeNewsCursor(article: { publishedAt: Date; id: number }): string {
  return encodeCursor({ t: article.publishedAt.getTime(), i: article.id });
}

/** La posición de un cursor, o `null` si no es uno de los que da la API. */
export function decodeNewsCursor(cursor: string): NewsPosition | null {
  return decodeCursor(cursor, isNewsPosition);
}
