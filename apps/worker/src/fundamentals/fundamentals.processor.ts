import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { BeforeApplicationShutdown, Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';

import { throttle } from '../common/throttle';
import {
  FUNDAMENTALS_DAILY_CHECK,
  FUNDAMENTALS_JOB_NAMES,
  FUNDAMENTALS_LOADER,
  FUNDAMENTALS_QUEUE,
  type FundamentalsLoadData,
} from '../constants';
import { describeError } from '../jobs/errors';
import type { FundamentalsDailyCheck } from './daily-check';
import type { FundamentalsLoader } from './fundamentals-loader';

/**
 * Worker de BullMQ de la cola `fundamentals`, con concurrencia 1: la SEC admite como mucho unas 5
 * peticiones por segundo y los datos de una empresa pesan varios MB. Va en una cola propia para que
 * la carga de una ficha no espere detrás de los sondeos de precios.
 */
@Processor(FUNDAMENTALS_QUEUE, { concurrency: 1 })
export class FundamentalsProcessor extends WorkerHost implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Fundamentales');
  private readonly logConnectionError = throttle((error: unknown) => {
    this.logger.warn(
      `Error en la conexión de la cola de fundamentales con Redis: ${describeError(error)}`,
    );
  }, 30_000);

  constructor(
    @Inject(FUNDAMENTALS_LOADER) private readonly loader: FundamentalsLoader,
    @Inject(FUNDAMENTALS_DAILY_CHECK) private readonly dailyCheck: FundamentalsDailyCheck,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === FUNDAMENTALS_JOB_NAMES.load) {
      return this.loader.load(job.data as FundamentalsLoadData, {
        attempt: job.attemptsMade + 1,
        attempts: job.opts.attempts ?? 1,
      });
    }
    if (job.name === FUNDAMENTALS_JOB_NAMES.daily) {
      const started = performance.now();
      const summary = await this.dailyCheck.run();
      const seconds = ((performance.now() - started) / 1000).toFixed(2);
      this.logger.log(
        `Comprobación diaria: ${summary.checked} acciones revisadas, ${summary.reloads} con informe ` +
          `nuevo, ${summary.refreshes} refrescos de Finnhub, ${summary.failures} fallos, ${seconds} s` +
          (summary.detail ? ` (${summary.detail})` : ''),
      );
      return summary;
    }
    throw new UnrecoverableError(`Job de fundamentales desconocido: "${job.name}"`);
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
