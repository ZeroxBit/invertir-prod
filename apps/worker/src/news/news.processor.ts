import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { BeforeApplicationShutdown, Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';

import { throttle } from '../common/throttle';
import {
  NEWS_FEEDS_RUNNER,
  NEWS_JOB_NAMES,
  NEWS_LOADER,
  NEWS_QUEUE,
  type NewsLoadData,
} from '../constants';
import { describeError } from '../jobs/errors';
import type { NewsFeedsRunner } from './news-feeds';
import type { NewsLoader } from './news-loader';

/**
 * Worker de BullMQ de la cola `news`, con concurrencia 1: un solo cliente de Finnhub y su límite de
 * peticiones por minuto. Va en una cola propia para que la descarga de una ficha no espere ni a la SEC
 * ni al limitador de créditos de Twelve Data.
 */
@Processor(NEWS_QUEUE, { concurrency: 1 })
export class NewsProcessor extends WorkerHost implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Noticias');
  private readonly logConnectionError = throttle((error: unknown) => {
    this.logger.warn(
      `Error en la conexión de la cola de noticias con Redis: ${describeError(error)}`,
    );
  }, 30_000);

  constructor(
    @Inject(NEWS_LOADER) private readonly loader: NewsLoader,
    @Inject(NEWS_FEEDS_RUNNER) private readonly feeds: NewsFeedsRunner,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    const attempt = { attempt: job.attemptsMade + 1, attempts: job.opts.attempts ?? 1 };
    if (job.name === NEWS_JOB_NAMES.load)
      return this.loader.load(job.data as NewsLoadData, attempt);
    if (job.name === NEWS_JOB_NAMES.feeds) return this.feeds.run(attempt);
    throw new UnrecoverableError(`Job de noticias desconocido: "${job.name}"`);
  }

  /** Errores del worker que no son de un job (casi siempre, Redis caído). */
  @OnWorkerEvent('error')
  onError(error: unknown): void {
    this.logConnectionError(error);
  }

  /** Primera fase del apagado: espera a que el worker termine el job en curso. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.worker.close();
  }
}
