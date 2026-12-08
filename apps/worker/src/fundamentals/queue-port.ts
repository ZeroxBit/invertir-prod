import type { JobsOptions, Queue } from 'bullmq';

import { FUNDAMENTALS_JOB_NAMES, type FundamentalsLoadData } from '../constants';

/** Opciones de los jobs de fundamentales: 3 intentos con backoff exponencial desde 10 s. */
export const FUNDAMENTALS_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10_000 },
  // Se borran al terminar: así el `jobId` por símbolo queda libre para la siguiente carga. El estado
  // (y el motivo de un fallo) vive en `fundamentals_status`, no en Redis.
  removeOnComplete: true,
  removeOnFail: true,
};

/** Cron de la comprobación diaria: 08:00 UTC. */
export const FUNDAMENTALS_DAILY_PATTERN = '0 8 * * *';

/** Identificador del job de una carga: UNO por símbolo como mucho a la vez. */
export function fundamentalsJobId(symbol: string): string {
  return `fundamentals-load-${symbol}`;
}

/** Lo que el worker necesita de la cola de fundamentales (BullMQ en producción; un doble en los tests). */
export interface FundamentalsQueuePort {
  /**
   * Encola la carga de una acción con el `jobId` del símbolo. Si ya hay un job de ese símbolo
   * esperando o en curso, no hace nada.
   *
   * @returns `true` si se encoló.
   */
  enqueueLoad(data: FundamentalsLoadData): Promise<boolean>;
  /** Deja registrada la comprobación diaria (08:00 UTC). */
  ensureDailyCheck(): Promise<void>;
}

/** {@link FundamentalsQueuePort} sobre la cola `fundamentals` de BullMQ. */
export class BullFundamentalsQueue implements FundamentalsQueuePort {
  constructor(private readonly queue: Queue) {}

  async enqueueLoad(data: FundamentalsLoadData): Promise<boolean> {
    const jobId = fundamentalsJobId(data.symbol);
    if (await this.queue.getJob(jobId)) return false;
    await this.queue.add(FUNDAMENTALS_JOB_NAMES.load, data, {
      ...FUNDAMENTALS_JOB_OPTIONS,
      jobId,
    });
    return true;
  }

  async ensureDailyCheck(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'fundamentals-daily',
      { pattern: FUNDAMENTALS_DAILY_PATTERN, tz: 'UTC' },
      { name: FUNDAMENTALS_JOB_NAMES.daily, data: {}, opts: FUNDAMENTALS_JOB_OPTIONS },
    );
  }
}
