import type { FinnhubNewsArticle } from '@invertir/fundamentals';
import { NEWS_SUMMARY_MAX_LENGTH } from '@invertir/shared';

/** Mayor `provider_id` que cabe en la columna (`INTEGER`). */
const MAX_PROVIDER_ID = 2_147_483_647;

/** Texto con algún carácter que no sea un espacio (`~ '\S'` en la BD). */
function hasContent(text: string): boolean {
  return /\S/.test(text);
}

/** Un sustituto UTF-16 sin su pareja: no es UTF-8 válido y Postgres lo rechaza. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** `true` si el texto no tiene caracteres que Postgres rechaza (NUL y sustitutos desparejados). */
function isStorable(text: string): boolean {
  return !text.includes('\u0000') && !LONE_SURROGATE.test(text);
}

/** Caracteres (puntos de código, como `char_length`) de un texto. */
function charLength(text: string): number {
  return [...text].length;
}

/**
 * Indica si una noticia cumple las reglas de los CHECK de `news_articles` (migración `news`):
 *
 * - `provider_id` entero positivo (y que quepa en un `INTEGER`);
 * - `headline`, `source` y `url` con contenido, y `url` que empieza por `http://` o `https://`;
 * - `summary` nulo, o con contenido y de {@link NEWS_SUMMARY_MAX_LENGTH} caracteres como máximo;
 * - fecha de publicación válida y texto que Postgres admite (sin NUL).
 *
 * El cliente de Finnhub ya descarta lo inválido; esto es la segunda barrera, para que una fila que
 * la BD rechazaría no tumbe el lote entero.
 */
export function isValidNewsArticle(article: FinnhubNewsArticle): boolean {
  const { providerId, headline, summary, source, url, publishedAt } = article;
  if (!Number.isInteger(providerId) || providerId <= 0 || providerId > MAX_PROVIDER_ID)
    return false;
  if (!(publishedAt instanceof Date) || Number.isNaN(publishedAt.getTime())) return false;
  for (const text of [headline, source, url]) {
    if (typeof text !== 'string' || !hasContent(text) || !isStorable(text)) return false;
  }
  if (!/^https?:\/\/\S/i.test(url)) return false;
  if (summary !== null) {
    if (typeof summary !== 'string' || !hasContent(summary) || !isStorable(summary)) return false;
    if (charLength(summary) > NEWS_SUMMARY_MAX_LENGTH) return false;
  }
  return true;
}

/** Resultado de {@link prepareNews}. */
export interface PreparedNews {
  /** Noticias que se guardan, sin repetidos (por `providerId`) y en el orden recibido. */
  articles: FinnhubNewsArticle[];
  /** Las que incumplen las reglas de la BD y se descartan. */
  invalid: number;
  /** Las anteriores al límite de retención: se borrarían en la siguiente limpieza. */
  expired: number;
}

/**
 * Deja listas las noticias para guardarlas: descarta las inválidas y las que ya habría que borrar por
 * antiguas, y quita los repetidos (una sentencia `INSERT ... ON CONFLICT DO UPDATE` no admite dos
 * filas con la misma clave).
 *
 * @param retentionCutoff Las publicadas antes de este instante no se guardan.
 */
export function prepareNews(
  articles: readonly FinnhubNewsArticle[],
  retentionCutoff: Date,
): PreparedNews {
  const seen = new Set<number>();
  const kept: FinnhubNewsArticle[] = [];
  let invalid = 0;
  let expired = 0;
  for (const article of articles) {
    if (!isValidNewsArticle(article)) {
      invalid++;
      continue;
    }
    if (seen.has(article.providerId)) continue;
    seen.add(article.providerId);
    if (article.publishedAt.getTime() < retentionCutoff.getTime()) {
      expired++;
      continue;
    }
    kept.push(article);
  }
  return { articles: kept, invalid, expired };
}
