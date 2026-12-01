import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { BeforeApplicationShutdown, Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { throttle } from '../common/throttle';
import { JOB_RUNNER, QUEUE_NAME, STOP_SIGNAL, type JobData } from '../constants';
import { describeError } from './errors';
import type { JobRunner } from './job-runner';
import type { StopSignal } from './stop-signal';
import type { JobSummary } from './types';

/**
 * Worker de BullMQ de la cola `market-data`, con concurrencia 1: el limitador de créditos del
 * proveedor vive en la memoria de este proceso, y dos jobs a la vez se lo saltarían.
 */
@Processor(QUEUE_NAME, { concurrency: 1 })
export class JobsProcessor extends WorkerHost implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Apagado');
  private readonly connectionLogger = new Logger('Cola');
  private readonly logConnectionError = throttle((error: unknown) => {
    this.connectionLogger.warn(
      `Error en la conexión de la cola con Redis: ${describeError(error)}`,
    );
  }, 30_000);

  constructor(
    @Inject(JOB_RUNNER) private readonly runner: JobRunner,
    @Inject(STOP_SIGNAL) private readonly stop: StopSignal,
  ) {
    super();
  }

  process(job: Job<JobData, JobSummary>): Promise<JobSummary> {
    return this.runner.run(job.name, job.data, {
      attempt: job.attemptsMade + 1,
      attempts: job.opts.attempts ?? 1,
    });
  }

  /**
   * Errores del worker de BullMQ que no son de un job (casi siempre, Redis caído). Sin este
   * listener BullMQ los escribiría con `console.error`, una vez por reintento.
   */
  @OnWorkerEvent('error')
  onError(error: unknown): void {
    this.logConnectionError(error);
  }

  /**
   * Primera fase del apagado: avisa a los handlers para que paren entre símbolos y espera a que el
   * worker termine el job en curso. Va ANTES de cerrar Prisma y Redis (`onApplicationShutdown`),
   * que el job todavía usa.
   */
  async beforeApplicationShutdown(): Promise<void> {
    this.stop.request();
    this.logger.log('Cerrando el worker de BullMQ (se espera al job en curso)...');
    await this.worker.close();
  }
}
