import type { JobsOptions, Queue } from 'bullmq';

import { NEWS_FEED_INTERVAL_MINUTES } from '@invertir/shared';

import { NEWS_JOB_NAMES, type NewsLoadData } from '../constants';

/** Opciones de los jobs de noticias: 3 intentos con una espera corta (5 s, 10 s) entre ellos. */
export const NEWS_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  // Se borran al terminar: así el `jobId` por símbolo queda libre para la siguiente descarga. El
  // estado (y el motivo de un fallo) vive en `news_status` y `news_feeds`, no en Redis.
  removeOnComplete: true,
  removeOnFail: true,
};

/** Identificador del scheduler de las categorías generales. */
export const NEWS_FEEDS_SCHEDULER_ID = 'news-feeds';

/** Cada cuánto se repite la descarga de las categorías generales (en milisegundos). */
export const NEWS_FEEDS_EVERY_MS = NEWS_FEED_INTERVAL_MINUTES * 60_000;

/** Identificador del job de una descarga de valor: UNO por símbolo como mucho a la vez. */
export function newsLoadJobId(symbol: string): string {
  return `news-load-${symbol}`;
}

/** Identificador de la pasada de categorías generales que se encola al arrancar. */
export const NEWS_FEEDS_PASS_JOB_ID = 'news-feeds-pass';

/** Lo que el worker necesita de la cola de noticias (BullMQ en producción; un doble en los tests). */
export interface NewsQueuePort {
  /**
   * Encola la descarga de las noticias de un valor con el `jobId` del símbolo. Si ya hay un job de ese
   * símbolo esperando o en curso, no hace nada.
   *
   * @returns `true` si se encoló.
   */
  enqueueLoad(data: NewsLoadData): Promise<boolean>;
  /**
   * Encola una pasada de las categorías generales (solo descarga las vencidas). Si ya hay una
   * esperando, no hace nada.
   *
   * @returns `true` si se encoló.
   */
  enqueueFeedsPass(): Promise<boolean>;
  /**
   * Deja registrado el job periódico de las categorías generales sin lanzar ejecuciones de más:
   * si ya existe con el mismo intervalo, no lo toca (un `upsert` lanzaría el job al instante en cada
   * reinicio); si no existe o tiene otro intervalo, lo registra y la primera ejecución llega pasado
   * el intervalo (la pasada del arranque se encola aparte).
   */
  ensureFeedsScheduler(): Promise<void>;
}

/** {@link NewsQueuePort} sobre la cola `news` de BullMQ. */
export class BullNewsQueue implements NewsQueuePort {
  /**
   * @param jobOptions Opciones de cada job; las de producción por defecto (los tests de integración
   *   acortan la espera entre reintentos).
   */
  constructor(
    private readonly queue: Queue,
    private readonly jobOptions: JobsOptions = NEWS_JOB_OPTIONS,
  ) {}

  async enqueueLoad(data: NewsLoadData): Promise<boolean> {
    const jobId = newsLoadJobId(data.symbol);
    if (await this.queue.getJob(jobId)) return false;
    await this.queue.add(NEWS_JOB_NAMES.load, data, { ...this.jobOptions, jobId });
    return true;
  }

  async enqueueFeedsPass(): Promise<boolean> {
    if (await this.queue.getJob(NEWS_FEEDS_PASS_JOB_ID)) return false;
    await this.queue.add(
      NEWS_JOB_NAMES.feeds,
      {},
      { ...this.jobOptions, jobId: NEWS_FEEDS_PASS_JOB_ID },
    );
    return true;
  }

  async ensureFeedsScheduler(): Promise<void> {
    const existing = await this.queue.getJobScheduler(NEWS_FEEDS_SCHEDULER_ID);
    if (existing?.every === NEWS_FEEDS_EVERY_MS && existing.name === NEWS_JOB_NAMES.feeds) return;
    await this.queue.upsertJobScheduler(
      NEWS_FEEDS_SCHEDULER_ID,
      {
        every: NEWS_FEEDS_EVERY_MS,
        // `startDate` en el futuro retrasa la primera ejecución en lugar de lanzarla ya: la pasada
        // del arranque se encola aparte, y así no hay dos seguidas.
        startDate: new Date(Date.now() + NEWS_FEEDS_EVERY_MS),
      },
      { name: NEWS_JOB_NAMES.feeds, data: {}, opts: this.jobOptions },
    );
  }
}
