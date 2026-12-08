import type { FinnhubNewsArticle } from '@invertir/fundamentals';
import {
  NEWS_FEED_CATEGORIES,
  type NewsArticleCategory,
  type NewsFeedCategory,
} from '@invertir/shared';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { NEWS_BATCH_SIZE } from '../constants';
import { PrismaService } from '../prisma/prisma.service';
import type {
  FailedClose,
  InstrumentRef,
  NewsFeedRow,
  NewsStatusRow,
  NewsStore,
  SaveResult,
} from './store';

/** Tiempo máximo de la transacción de guardado (por defecto Prisma da 5 s). */
const TRANSACTION_TIMEOUT_MS = 30_000;

const iso = (date: Date): string => date.toISOString();

/** Divide una lista en lotes de como mucho `size` elementos. */
function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size));
  }
  return result;
}

/** Cliente de las consultas de una transacción (o el propio Prisma). */
type Client = Prisma.TransactionClient;

/** Tablas de noticias con Prisma. */
@Injectable()
export class PrismaNewsStore implements NewsStore {
  constructor(private readonly prisma: PrismaService) {}

  async findInstrument(symbol: string): Promise<InstrumentRef | undefined> {
    const row = await this.prisma.instrument.findUnique({
      where: { symbol },
      select: { id: true, symbol: true, type: true, isActive: true },
    });
    return row ?? undefined;
  }

  async getStatus(instrumentId: number): Promise<NewsStatusRow | undefined> {
    const row = await this.prisma.instrumentNewsStatus.findUnique({
      where: { instrumentId },
      select: { status: true, message: true, requestedAt: true, fetchedAt: true, updatedAt: true },
    });
    return row ?? undefined;
  }

  async markLoading(instrumentId: number, now: Date): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO news_status (instrument_id, status, updated_at)
      VALUES (${instrumentId}, 'loading', ${iso(now)}::timestamptz)
      ON CONFLICT (instrument_id) DO UPDATE SET
        status = CASE WHEN news_status.status = 'ready' THEN 'ready'::news_state
                      ELSE 'loading'::news_state END,
        message = CASE WHEN news_status.status = 'ready' THEN news_status.message ELSE NULL END,
        updated_at = CASE WHEN news_status.status = 'ready' THEN news_status.updated_at
                          ELSE ${iso(now)}::timestamptz END
    `;
  }

  async saveCompanyNews(input: {
    instrumentId: number;
    articles: readonly FinnhubNewsArticle[];
    startedAt: Date;
    now: Date;
  }): Promise<SaveResult> {
    const { instrumentId, articles, startedAt, now } = input;
    return this.prisma.$transaction(
      async (tx) => {
        const total: SaveResult = { inserted: 0, promoted: 0, rejected: 0 };
        for (const batch of chunks(articles, NEWS_BATCH_SIZE)) {
          const result = await this.upsertArticles(tx, 'company', batch);
          total.inserted += result.inserted;
          total.promoted += result.promoted;
          total.rejected += result.rejected;
          // Se enlazan TODAS las del lote, también las que ya existían por otro valor.
          await tx.$executeRaw`
            INSERT INTO news_instruments (instrument_id, article_id)
            SELECT ${instrumentId}, a.id
            FROM news_articles a
            WHERE a.provider_id = ANY(${batch.map((article) => article.providerId)}::int[])
            ON CONFLICT DO NOTHING
          `;
        }
        await tx.$executeRaw`
          INSERT INTO news_status (instrument_id, status, message, requested_at, fetched_at, updated_at)
          VALUES (${instrumentId}, 'ready', NULL, NULL, ${iso(now)}::timestamptz, ${iso(now)}::timestamptz)
          ON CONFLICT (instrument_id) DO UPDATE SET
            status = 'ready', message = NULL,
            fetched_at = ${iso(now)}::timestamptz, updated_at = ${iso(now)}::timestamptz,
            requested_at = CASE
              WHEN news_status.requested_at IS NULL
                OR news_status.requested_at <= ${iso(startedAt)}::timestamptz THEN NULL
              ELSE news_status.requested_at END
        `;
        return total;
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );
  }

  async closeCompany(
    instrumentId: number,
    close: FailedClose & { startedAt: Date },
  ): Promise<void> {
    const { status, message, now, startedAt } = close;
    await this.prisma.$executeRaw`
      INSERT INTO news_status (instrument_id, status, message, requested_at, updated_at)
      VALUES (${instrumentId}, ${status}::news_state, ${message}, NULL, ${iso(now)}::timestamptz)
      ON CONFLICT (instrument_id) DO UPDATE SET
        status = EXCLUDED.status, message = EXCLUDED.message, updated_at = EXCLUDED.updated_at,
        requested_at = CASE
          WHEN news_status.requested_at IS NULL
            OR news_status.requested_at <= ${iso(startedAt)}::timestamptz THEN NULL
          ELSE news_status.requested_at END
    `;
  }

  async listPending(): Promise<string[]> {
    const rows = await this.prisma.instrumentNewsStatus.findMany({
      where: { requestedAt: { not: null }, instrument: { isActive: true } },
      select: { instrument: { select: { symbol: true } } },
      orderBy: { requestedAt: 'asc' },
    });
    return rows.map((row) => row.instrument.symbol);
  }

  async listStuckLoading(olderThan: Date): Promise<string[]> {
    const rows = await this.prisma.instrumentNewsStatus.findMany({
      where: { status: 'loading', updatedAt: { lte: olderThan }, instrument: { isActive: true } },
      select: { instrument: { select: { symbol: true } } },
      orderBy: { updatedAt: 'asc' },
    });
    return rows.map((row) => row.instrument.symbol);
  }

  async listFeeds(): Promise<NewsFeedRow[]> {
    const rows = await this.prisma.newsFeed.findMany({
      select: { category: true, status: true, message: true, fetchedAt: true, updatedAt: true },
    });
    return rows.filter(
      (row): row is typeof row & { category: NewsFeedCategory } => row.category !== 'company',
    );
  }

  async markFeedLoading(category: NewsFeedCategory, now: Date): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO news_feeds (category, status, updated_at)
      VALUES (${category}::news_category, 'loading', ${iso(now)}::timestamptz)
      ON CONFLICT (category) DO UPDATE SET
        status = CASE WHEN news_feeds.status = 'ready' THEN 'ready'::news_state
                      ELSE 'loading'::news_state END,
        message = CASE WHEN news_feeds.status = 'ready' THEN news_feeds.message ELSE NULL END,
        updated_at = CASE WHEN news_feeds.status = 'ready' THEN news_feeds.updated_at
                          ELSE ${iso(now)}::timestamptz END
    `;
  }

  async saveFeedNews(input: {
    category: NewsFeedCategory;
    articles: readonly FinnhubNewsArticle[];
    now: Date;
  }): Promise<SaveResult> {
    const { category, articles, now } = input;
    return this.prisma.$transaction(
      async (tx) => {
        const total: SaveResult = { inserted: 0, promoted: 0, rejected: 0 };
        for (const batch of chunks(articles, NEWS_BATCH_SIZE)) {
          const result = await this.upsertArticles(tx, category, batch);
          total.inserted += result.inserted;
          total.promoted += result.promoted;
          total.rejected += result.rejected;
        }
        await tx.$executeRaw`
          INSERT INTO news_feeds (category, status, message, fetched_at, updated_at)
          VALUES (${category}::news_category, 'ready', NULL, ${iso(now)}::timestamptz, ${iso(now)}::timestamptz)
          ON CONFLICT (category) DO UPDATE SET
            status = 'ready', message = NULL,
            fetched_at = ${iso(now)}::timestamptz, updated_at = ${iso(now)}::timestamptz
        `;
        return total;
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );
  }

  async closeFeed(category: NewsFeedCategory, close: FailedClose): Promise<void> {
    const { status, message, now } = close;
    await this.prisma.$executeRaw`
      INSERT INTO news_feeds (category, status, message, updated_at)
      VALUES (${category}::news_category, ${status}::news_state, ${message}, ${iso(now)}::timestamptz)
      ON CONFLICT (category) DO UPDATE SET
        status = EXCLUDED.status, message = EXCLUDED.message, updated_at = EXCLUDED.updated_at
    `;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await this.prisma.newsArticle.deleteMany({
      where: { publishedAt: { lt: cutoff } },
    });
    return result.count;
  }

  async markFeedsUnavailable(message: string, now: Date): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO news_feeds (category, status, message, updated_at)
      SELECT t.category::news_category, 'unavailable'::news_state, ${message}, ${iso(now)}::timestamptz
      FROM unnest(${[...NEWS_FEED_CATEGORIES]}::text[]) AS t(category)
      ON CONFLICT (category) DO UPDATE SET
        status = 'unavailable', message = ${message}, updated_at = ${iso(now)}::timestamptz
      WHERE NOT (news_feeds.status = 'unavailable' AND news_feeds.message IS NOT DISTINCT FROM ${message})
    `;
  }

  async restoreUnavailable(
    message: string,
    now: Date,
  ): Promise<{ feeds: number; instruments: number }> {
    const feeds = await this.prisma.$executeRaw`
      UPDATE news_feeds
      SET status = 'pending', message = NULL, updated_at = ${iso(now)}::timestamptz
      WHERE status = 'unavailable' AND message = ${message}
    `;
    const instruments = await this.prisma.$executeRaw`
      UPDATE news_status
      SET status = 'pending', message = NULL, updated_at = ${iso(now)}::timestamptz
      WHERE status = 'unavailable' AND message = ${message}
    `;
    return { feeds, instruments };
  }

  /**
   * Guarda un lote (hasta {@link NEWS_BATCH_SIZE}) de una categoría con UNA sola sentencia, sin una
   * consulta por noticia:
   *
   * - `INSERT ... ON CONFLICT (provider_id)`: una noticia que ya existe no cambia, salvo que la
   *   guardada sea `company` y la nueva venga de una categoría general: entonces pasa a la general
   *   (si no, `GET /news`, que nunca muestra `company`, no la vería). Al revés no: una general
   *   encontrada en un valor sigue siendo general.
   * - Solo entran las filas que cumplen las reglas de los CHECK de la tabla (los mismos predicados):
   *   la BD nunca rechaza el lote por una fila mal formada; las que no pasan se cuentan en
   *   `rejected`.
   */
  private async upsertArticles(
    tx: Client,
    category: NewsArticleCategory,
    batch: readonly FinnhubNewsArticle[],
  ): Promise<SaveResult> {
    if (batch.length === 0) return { inserted: 0, promoted: 0, rejected: 0 };
    const rows = await tx.$queryRaw<Array<{ valid: number; inserted: number; promoted: number }>>`
      WITH incoming AS (
        SELECT t.provider_id, t.headline, t.summary, t.source, t.url, t.published_at::timestamptz AS published_at
        FROM unnest(
          ${batch.map((article) => article.providerId)}::int[],
          ${batch.map((article) => article.headline)}::text[],
          ${batch.map((article) => article.summary)}::text[],
          ${batch.map((article) => article.source)}::text[],
          ${batch.map((article) => article.url)}::text[],
          ${batch.map((article) => iso(article.publishedAt))}::text[]
        ) AS t(provider_id, headline, summary, source, url, published_at)
      ), valid AS (
        SELECT * FROM incoming
        WHERE provider_id > 0
          AND headline ~ '\\S' AND source ~ '\\S'
          AND url ~ '\\S' AND url ~* '^https?://\\S'
          AND (summary IS NULL OR (summary ~ '\\S' AND char_length(summary) <= 280))
      ), upserted AS (
        INSERT INTO news_articles (provider_id, category, headline, summary, source, url, published_at)
        SELECT provider_id, ${category}::news_category, headline, summary, source, url, published_at
        FROM valid
        ON CONFLICT (provider_id) DO UPDATE SET category = EXCLUDED.category
          WHERE news_articles.category = 'company' AND EXCLUDED.category <> 'company'
        RETURNING (xmax = 0) AS inserted
      )
      SELECT
        (SELECT count(*) FROM valid)::int AS valid,
        (SELECT count(*) FROM upserted WHERE inserted)::int AS inserted,
        (SELECT count(*) FROM upserted WHERE NOT inserted)::int AS promoted
    `;
    const row = rows[0];
    const valid = row?.valid ?? 0;
    return {
      inserted: row?.inserted ?? 0,
      promoted: row?.promoted ?? 0,
      rejected: batch.length - valid,
    };
  }
}
