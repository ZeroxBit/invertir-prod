import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { NewsArticleCategory } from '@invertir/shared';

import { PrismaService } from '../prisma/prisma.service';
import {
  NEWS_ARTICLE_SELECT,
  type NewsArticleRecord,
  type NewsFeedRow,
  type NewsPosition,
  type NewsStatusRow,
} from './news.types';

/** Orden de todas las listas de noticias: la más reciente primero y, a igual hora, la de mayor `id`. */
const NEWS_ORDER: Prisma.NewsArticleOrderByWithRelationInput[] = [
  { publishedAt: 'desc' },
  { id: 'desc' },
];

/**
 * Las noticias que van DESPUÉS de `position` en el orden `published_at DESC, id DESC`: las de hora
 * anterior y, a la misma hora, las de menor `id`. Sin posición, ninguna restricción.
 */
function after(position: NewsPosition | undefined): Prisma.NewsArticleWhereInput {
  if (position === undefined) return {};
  const publishedAt = new Date(position.t);
  return {
    OR: [{ publishedAt: { lt: publishedAt } }, { publishedAt, id: { lt: position.i } }],
  };
}

/** Acceso a las tablas de noticias (solo lectura, salvo la solicitud de descarga de un valor). */
@Injectable()
export class NewsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Una página de noticias de las categorías indicadas, a partir de `position`. `take` es el
   * tamaño de la página más una (para saber si hay más).
   */
  findByCategories(
    categories: readonly NewsArticleCategory[],
    position: NewsPosition | undefined,
    take: number,
  ): Promise<NewsArticleRecord[]> {
    return this.prisma.newsArticle.findMany({
      where: { category: { in: [...categories] }, ...after(position) },
      orderBy: NEWS_ORDER,
      take,
      select: NEWS_ARTICLE_SELECT,
    });
  }

  /**
   * Una página de las noticias enlazadas a un instrumento (`news_instruments`), sea cual sea la
   * categoría con la que se guardaron (una noticia de empresa puede haber pasado a una general).
   */
  findByInstrument(
    instrumentId: number,
    position: NewsPosition | undefined,
    take: number,
  ): Promise<NewsArticleRecord[]> {
    return this.prisma.newsArticle.findMany({
      where: { instruments: { some: { instrumentId } }, ...after(position) },
      orderBy: NEWS_ORDER,
      take,
      select: NEWS_ARTICLE_SELECT,
    });
  }

  /** Filas de `news_feeds` de las categorías indicadas (las que no tienen fila no salen). */
  findFeeds(categories: readonly NewsArticleCategory[]): Promise<NewsFeedRow[]> {
    return this.prisma.newsFeed.findMany({
      where: { category: { in: [...categories] } },
      select: { category: true, status: true, message: true, fetchedAt: true, updatedAt: true },
    });
  }

  /** Fila de `news_status` del instrumento, o `null` si nunca se ha pedido la descarga. */
  findStatus(instrumentId: number): Promise<NewsStatusRow | null> {
    return this.prisma.instrumentNewsStatus.findUnique({
      where: { instrumentId },
      select: { status: true, message: true, requestedAt: true, fetchedAt: true, updatedAt: true },
    });
  }

  /**
   * Escribe la solicitud de descarga (`requested_at = at`) si, y solo si, la fila sigue como la leyó
   * quien llama (`observed`). Devuelve `true` solo para quien la escribe.
   *
   * Es una escritura condicional (compare-and-swap) en una sola sentencia: de varias peticiones
   * simultáneas que vieron el mismo estado, solo una cambia la fila; las demás encuentran
   * `requested_at` ya cambiado y no hacen nada. Sin fila (`observed` nulo), `INSERT ... ON CONFLICT DO
   * NOTHING` hace lo mismo: solo una la crea, en `pending`.
   *
   * Si el estado es `ready` o `loading` lo conserva (con su `message` y su `updated_at`: se siguen
   * sirviendo las noticias que hay o el worker sigue en ello); en cualquier otro pasa a `pending`, con
   * `message` nulo y `updated_at` = `at`. El worker pone `requested_at` a nulo al terminar.
   */
  async recordRequest(
    instrumentId: number,
    observed: NewsStatusRow | null,
    at: Date,
  ): Promise<boolean> {
    const atIso = at.toISOString();
    const written =
      observed === null
        ? await this.prisma.$executeRaw`
            INSERT INTO news_status (instrument_id, status, requested_at, updated_at)
            VALUES (${instrumentId}, 'pending', ${atIso}::timestamptz, ${atIso}::timestamptz)
            ON CONFLICT (instrument_id) DO NOTHING
          `
        : await this.prisma.$executeRaw`
            UPDATE news_status
            SET requested_at = ${atIso}::timestamptz,
                status = CASE WHEN status IN ('ready', 'loading') THEN status ELSE 'pending' END,
                message = CASE WHEN status IN ('ready', 'loading') THEN message ELSE NULL END,
                updated_at = CASE WHEN status IN ('ready', 'loading') THEN updated_at
                                  ELSE ${atIso}::timestamptz END
            WHERE instrument_id = ${instrumentId}
              AND status = ${observed.status}::news_state
              AND requested_at IS NOT DISTINCT FROM ${observed.requestedAt?.toISOString() ?? null}::timestamptz
              AND fetched_at IS NOT DISTINCT FROM ${observed.fetchedAt?.toISOString() ?? null}::timestamptz
          `;
    return written === 1;
  }
}
