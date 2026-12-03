import type { JobsOptions, Queue } from 'bullmq';

import { JOB_ATTEMPTS, JOB_BACKOFF_DELAY_MS, type JobData, type JobName } from '../constants';
import type { RepeatSpec } from './schedule';

/** Opciones de todos los jobs: 3 intentos con backoff exponencial desde 30 s. */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: JOB_ATTEMPTS,
  backoff: { type: 'exponential', delay: JOB_BACKOFF_DELAY_MS },
  // Sin esto, un sondeo cada 10 s llenaría Redis de jobs terminados.
  removeOnComplete: { count: 20 },
  removeOnFail: { count: 100 },
};

/** Lo que el worker necesita de la cola (BullMQ en producción; un doble en los tests). */
export interface JobQueuePort {
  /**
   * Deja registrado un job periódico, sin lanzar ejecuciones que gasten créditos de más:
   *
   * - Si ya existe uno por intervalo igual, no lo toca (con `upsertJobScheduler`, cada reinicio del
   *   worker lanzaría al instante el job; por ejemplo, con `nest start --watch`).
   * - Si existe con otro intervalo (el seguimiento cambió y el intervalo se adapta), lo actualiza
   *   y la primera ejecución con el nuevo intervalo llega pasado ese intervalo, no al instante.
   * - Solo si no existe, la primera ejecución es inmediata.
   */
  ensureScheduler(
    id: string,
    repeat: RepeatSpec,
    template: { name: JobName; data?: JobData },
  ): Promise<void>;
  /** Encola un job para que se ejecute en cuanto le toque. */
  add(name: JobName, data?: JobData): Promise<void>;
}

/** {@link JobQueuePort} sobre una cola de BullMQ. */
export class BullQueuePort implements JobQueuePort {
  constructor(private readonly queue: Queue) {}

  async ensureScheduler(
    id: string,
    repeat: RepeatSpec,
    template: { name: JobName; data?: JobData },
  ): Promise<void> {
    // Un scheduler por intervalo (`every`) lanza su primer job de inmediato cada vez que se hace
    // `upsert`; uno con cron espera a su próxima hora, así que ese se puede registrar siempre.
    let options = repeat;
    if (repeat.every !== undefined) {
      const existing = await this.queue.getJobScheduler(id);
      if (existing?.every === repeat.every && existing.name === template.name) return;
      // `startDate` en el futuro retrasa la primera ejecución en lugar de lanzarla ya.
      if (existing) options = { ...repeat, startDate: new Date(Date.now() + repeat.every) };
    }
    await this.queue.upsertJobScheduler(id, options, {
      name: template.name,
      data: template.data ?? {},
      opts: DEFAULT_JOB_OPTIONS,
    });
  }

  async add(name: JobName, data: JobData = {}): Promise<void> {
    await this.queue.add(name, data, DEFAULT_JOB_OPTIONS);
  }
}
