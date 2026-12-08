import type { Prisma } from '@prisma/client';
import type { NewsArticleCategory, NewsStatus } from '@invertir/shared';

/** Campos de una noticia (`news_articles`) que lee la API. */
export const NEWS_ARTICLE_SELECT = {
  id: true,
  headline: true,
  summary: true,
  source: true,
  url: true,
  publishedAt: true,
  category: true,
} as const satisfies Prisma.NewsArticleSelect;

/** Fila de `news_articles` con los campos de {@link NEWS_ARTICLE_SELECT}. */
export type NewsArticleRecord = Prisma.NewsArticleGetPayload<{
  select: typeof NEWS_ARTICLE_SELECT;
}>;

/** Posición de una noticia en el orden `published_at DESC, id DESC`: la de donde sigue la página. */
export interface NewsPosition {
  /** `published_at` en milisegundos (la BD guarda milisegundos: no se pierde nada). */
  t: number;
  /** `id` de la noticia. */
  i: number;
}

/** Fila de `news_feeds`: el estado de la descarga de una categoría general. */
export interface NewsFeedRow {
  category: NewsArticleCategory;
  status: NewsStatus;
  message: string | null;
  fetchedAt: Date | null;
  updatedAt: Date;
}

/** Fila de `news_status`: el estado de la descarga de las noticias de un valor. */
export interface NewsStatusRow {
  status: NewsStatus;
  message: string | null;
  requestedAt: Date | null;
  fetchedAt: Date | null;
  updatedAt: Date;
}
