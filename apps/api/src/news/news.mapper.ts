import type { NewsItem } from '@invertir/shared';

import type { NewsArticleRecord } from './news.types';

/** Una noticia de la BD como la devuelve la API (fechas en ISO 8601). */
export function toNewsItem(record: NewsArticleRecord): NewsItem {
  return {
    id: record.id,
    headline: record.headline,
    summary: record.summary,
    source: record.source,
    url: record.url,
    publishedAt: record.publishedAt.toISOString(),
    category: record.category,
  };
}
