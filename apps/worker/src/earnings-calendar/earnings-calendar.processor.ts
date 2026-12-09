import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { BeforeApplicationShutdown, Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';

import { throttle } from '../common/throttle';
import {
  EARNINGS_CALENDAR_JOB_NAMES,
  EARNINGS_CALENDAR_QUEUE,
  EARNINGS_CALENDAR_RUNNER,
} from '../constants';
import { describeError } from '../jobs/errors';
import type { EarningsCalendarRunner } from './earnings-calendar-sync';

/**
 * Worker de BullMQ de la cola `earnings-calendar`, con concurrencia 1. Va en una cola propia para que
 * la docena de peticiones de una pasada no hagan esperar a las noticias ni a los fundamentales (comparten
 * el cliente de Finnhub y su límite de peticiones por minuto, no la cola).
 */
@Processor(EARNINGS_CALENDAR_QUEUE, { concurrency: 1 })
export class EarningsCalendarProcessor extends WorkerHost implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Calendario');
  private readonly logConnectionError = throttle((error: unknown) => {
    this.logger.warn(
      `Error en la conexión de la cola del calendario de resultados con Redis: ${describeError(error)}`,
    );
  }, 30_000);

  constructor(@Inject(EARNINGS_CALENDAR_RUNNER) private readonly runner: EarningsCalendarRunner) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === EARNINGS_CALENDAR_JOB_NAMES.sync) {
      return this.runner.run({ attempt: job.attemptsMade + 1, attempts: job.opts.attempts ?? 1 });
    }
    throw new UnrecoverableError(`Job del calendario de resultados desconocido: "${job.name}"`);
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
