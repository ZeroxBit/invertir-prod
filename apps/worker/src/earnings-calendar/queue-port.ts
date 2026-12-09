import { EARNINGS_CALENDAR_REFRESH_MINUTES } from '@invertir/shared';
import type { JobsOptions, Queue } from 'bullmq';

import { EARNINGS_CALENDAR_JOB_NAMES } from '../constants';

/**
 * Opciones de los jobs del calendario: 3 intentos con espera exponencial de 30 s (30 s, 60 s). Una
 * pasada son una docena de peticiones: si Finnhub limita o falla, conviene dejarle respirar.
 */
export const EARNINGS_CALENDAR_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  // Se borran al terminar. El estado (y el motivo de un fallo) vive en `earnings_calendar_sync`, no
  // en Redis.
  removeOnComplete: true,
  removeOnFail: true,
};

/** Identificador del scheduler del calendario. */
export const EARNINGS_CALENDAR_SCHEDULER_ID = 'earnings-calendar-sync';

/** Cada cuánto se repite la descarga del calendario (en milisegundos). */
export const EARNINGS_CALENDAR_EVERY_MS = EARNINGS_CALENDAR_REFRESH_MINUTES * 60_000;

/** Identificador de la pasada que se encola al arrancar: una sola esperando como mucho. */
export const EARNINGS_CALENDAR_PASS_JOB_ID = 'earnings-calendar-pass';

/** Lo que el worker necesita de la cola del calendario (BullMQ en producción; un doble en los tests). */
export interface EarningsCalendarQueuePort {
  /**
   * Encola una pasada de descarga (solo descarga si el calendario está vencido). Si ya hay una
   * esperando o en curso, no hace nada.
   *
   * @returns `true` si se encoló.
   */
  enqueuePass(): Promise<boolean>;
  /**
   * Deja registrado el job periódico sin lanzar ejecuciones de más: si ya existe con el mismo
   * intervalo, no lo toca (un `upsert` lo lanzaría al instante en cada reinicio); si no existe o tiene
   * otro intervalo, lo registra y la primera ejecución llega pasado el intervalo (la pasada del
   * arranque se encola aparte).
   */
  ensureScheduler(): Promise<void>;
}

/** {@link EarningsCalendarQueuePort} sobre la cola `earnings-calendar` de BullMQ. */
export class BullEarningsCalendarQueue implements EarningsCalendarQueuePort {
  /**
   * @param jobOptions Opciones de cada job; las de producción por defecto (los tests de integración
   *   acortan la espera entre reintentos).
   */
  constructor(
    private readonly queue: Queue,
    private readonly jobOptions: JobsOptions = EARNINGS_CALENDAR_JOB_OPTIONS,
  ) {}

  async enqueuePass(): Promise<boolean> {
    if (await this.queue.getJob(EARNINGS_CALENDAR_PASS_JOB_ID)) return false;
    await this.queue.add(
      EARNINGS_CALENDAR_JOB_NAMES.sync,
      {},
      { ...this.jobOptions, jobId: EARNINGS_CALENDAR_PASS_JOB_ID },
    );
    return true;
  }

  async ensureScheduler(): Promise<void> {
    const existing = await this.queue.getJobScheduler(EARNINGS_CALENDAR_SCHEDULER_ID);
    if (
      existing?.every === EARNINGS_CALENDAR_EVERY_MS &&
      existing.name === EARNINGS_CALENDAR_JOB_NAMES.sync
    ) {
      return;
    }
    await this.queue.upsertJobScheduler(
      EARNINGS_CALENDAR_SCHEDULER_ID,
      {
        every: EARNINGS_CALENDAR_EVERY_MS,
        // `startDate` en el futuro retrasa la primera ejecución en lugar de lanzarla ya: la pasada
        // del arranque se encola aparte, y así no hay dos seguidas.
        startDate: new Date(Date.now() + EARNINGS_CALENDAR_EVERY_MS),
      },
      { name: EARNINGS_CALENDAR_JOB_NAMES.sync, data: {}, opts: this.jobOptions },
    );
  }
}
