import { NEWS_FEED_CATEGORIES, NEWS_RETENTION_DAYS, type NewsFeedCategory } from '@invertir/shared';

import { NEWS_FEED_FRESH_MS } from '../constants';
import type { JobLogger } from '../jobs/types';
import { prepareNews } from './articles';
import { fetchWithEmptyRetry, realSleep } from './empty-retry';
import { MSG_NO_KEY, finalFailureFor, isRetryable } from './messages';
import { describeNewsError, type AttemptInfo } from './news-loader';
import type { NewsSource } from './sources';
import type { NewsFeedRow, NewsStore } from './store';

const DAY_MS = 86_400_000;

/** Lo que se descargó de una categoría general. */
export interface FeedDownload {
  category: NewsFeedCategory;
  /** Noticias válidas recibidas. */
  received: number;
  /** Noticias nuevas en la BD. */
  inserted: number;
  /** Noticias que estaban como `company` y pasaron a esta categoría. */
  promoted: number;
}

/** Resultado de una pasada, para el resumen del log. */
export interface FeedsOutcome {
  downloads: FeedDownload[];
  /** Categorías cuya descarga falló en esta pasada. */
  failed: NewsFeedCategory[];
  /** Categorías que no hacía falta pedir (descargadas hace poco). */
  fresh: NewsFeedCategory[];
  /** Noticias borradas por la retención. */
  deleted: number;
}

/** Dependencias de {@link NewsFeedsRunner}. */
export interface NewsFeedsDeps {
  store: NewsStore;
  /** `null` si falta `FINNHUB_API_KEY`: las categorías quedan `unavailable` sin salir a la red. */
  source: NewsSource | null;
  logger: JobLogger;
  now: () => Date;
  /** Espera entre las dos preguntas ante una lista vacía; sustituible en los tests. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Descarga las cuatro categorías generales de Finnhub (`general`, `crypto`, `forex`, `merger`).
 *
 * - Solo pide las VENCIDAS: `fetched_at` nulo o de hace más de 9 minutos. Así ni un reinicio del
 *   worker ni el reintento de un job repiten peticiones. Una categoría que acaba de quedar
 *   `unavailable` por un fallo definitivo (el plan no la incluye) tampoco se repite en el reintento.
 * - Cada categoría es independiente: si una falla, las demás se guardan. Si alguna falla con un error
 *   reintentable, el job lanza el error para que BullMQ lo relance (con espera corta); el reintento
 *   solo repite las que faltan. En el último intento esa categoría queda en `error` con un mensaje
 *   para el usuario (nunca el del proveedor) y conserva su `fetched_at`.
 * - Una lista vacía no se cree a la primera: se espera 2 s y se pregunta otra vez; si sigue vacía se
 *   acepta (la categoría queda `ready` y no se borra nada).
 * - `status = loading` solo si la categoría no estaba `ready`: así la web no parpadea cada 10 minutos.
 * - Al final de cada pasada se borran las noticias con más de {@link NEWS_RETENTION_DAYS} días (sus
 *   enlaces caen en cascada). Un fallo aquí se registra y no hace fallar el job.
 * - Sin clave de Finnhub no se hace ninguna petición: las categorías quedan `unavailable`.
 */
export class NewsFeedsRunner {
  constructor(private readonly deps: NewsFeedsDeps) {}

  async run(attempt: AttemptInfo): Promise<FeedsOutcome> {
    const { store, source, logger, now } = this.deps;
    const outcome: FeedsOutcome = { downloads: [], failed: [], fresh: [], deleted: 0 };

    if (!source) {
      await store.markFeedsUnavailable(MSG_NO_KEY, now());
      return outcome;
    }

    const rows = new Map((await store.listFeeds()).map((row) => [row.category, row]));
    const due: NewsFeedCategory[] = [];
    for (const category of NEWS_FEED_CATEGORIES) {
      if (isDue(rows.get(category), now())) due.push(category);
      else outcome.fresh.push(category);
    }

    const failures: Array<{ category: NewsFeedCategory; error: unknown }> = [];
    for (const category of due) {
      try {
        if (rows.get(category)?.status !== 'ready') await store.markFeedLoading(category, now());
        outcome.downloads.push(await this.download(category, source));
      } catch (error) {
        failures.push({ category, error });
        outcome.failed.push(category);
      }
    }

    // La retención va al final de cada pasada y un fallo aquí no hace fallar el job.
    try {
      outcome.deleted = await store.deleteOlderThan(
        new Date(now().getTime() - NEWS_RETENTION_DAYS * DAY_MS),
      );
    } catch (error) {
      logger.warn(`No se pudieron borrar las noticias antiguas: ${describeNewsError(error)}`);
    }

    const lastAttempt = attempt.attempt >= attempt.attempts;
    let retryWith: unknown;
    for (const { category, error } of failures) {
      if (isRetryable(error) && !lastAttempt) {
        logger.warn(
          `Noticias ${category}: la descarga falló (intento ${attempt.attempt} de ` +
            `${attempt.attempts}, se reintentará): ${describeNewsError(error)}`,
        );
        retryWith ??= error;
        continue;
      }
      logger.warn(`Noticias ${category}: la descarga falló: ${describeNewsError(error)}`);
      const failure = finalFailureFor(error, true);
      try {
        await store.closeFeed(category, { ...failure, now: now() });
      } catch (closeError) {
        logger.warn(
          `Noticias ${category}: no se pudo anotar el fallo: ${describeNewsError(closeError)}`,
        );
      }
    }

    this.logPass(outcome);
    if (retryWith !== undefined) throw retryWith;
    return outcome;
  }

  /** Descarga y guarda una categoría. Lanza si falla (el llamador decide qué hacer). */
  private async download(category: NewsFeedCategory, source: NewsSource): Promise<FeedDownload> {
    const { store, logger, now } = this.deps;
    const raw = await fetchWithEmptyRetry(
      () => source.getMarketNews(category),
      this.deps.sleep ?? realSleep,
    );
    const cutoff = new Date(now().getTime() - NEWS_RETENTION_DAYS * DAY_MS);
    const prepared = prepareNews(raw, cutoff);
    if (prepared.invalid > 0) {
      logger.warn(
        `Noticias ${category}: se descartan ${prepared.invalid} que no cumplen las reglas de la BD`,
      );
    }
    const saved = await store.saveFeedNews({ category, articles: prepared.articles, now: now() });
    if (saved.rejected > 0) {
      logger.warn(`Noticias ${category}: la BD descartó ${saved.rejected} por sus reglas`);
    }
    return {
      category,
      received: prepared.articles.length,
      inserted: saved.inserted,
      promoted: saved.promoted,
    };
  }

  /** UNA línea por pasada con las nuevas de cada categoría; sin ruido si no cambió nada. */
  private logPass(outcome: FeedsOutcome): void {
    const added = outcome.downloads.reduce((sum, item) => sum + item.inserted, 0);
    if (added === 0 && outcome.deleted === 0 && outcome.failed.length === 0) return;
    const parts = outcome.downloads.map((item) => `${item.category} +${item.inserted}`);
    let line = `Noticias generales: ${parts.join(', ') || 'ninguna categoría descargada'}`;
    if (outcome.deleted > 0) line += `; ${outcome.deleted} antiguas borradas`;
    if (outcome.failed.length > 0) line += `; con fallos: ${outcome.failed.join(', ')}`;
    this.deps.logger.log(line);
  }
}

/**
 * ¿Hay que descargar esta categoría? Si `fetched_at` es nulo o tiene más de 9 minutos. Una que quedó
 * `unavailable` por un fallo definitivo hace menos de 9 minutos tampoco: no cambiaría nada
 * repetirlo (salvo que falte la clave, que se resuelve al reiniciar con ella).
 */
function isDue(row: NewsFeedRow | undefined, now: Date): boolean {
  if (!row) return true;
  if (
    row.status === 'unavailable' &&
    row.message !== MSG_NO_KEY &&
    now.getTime() - row.updatedAt.getTime() <= NEWS_FEED_FRESH_MS
  ) {
    return false;
  }
  return row.fetchedAt === null || now.getTime() - row.fetchedAt.getTime() > NEWS_FEED_FRESH_MS;
}
