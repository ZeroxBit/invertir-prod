import { describeFinnhubError } from '../finnhub/errors';
import type { JobLogger } from '../jobs/types';
import { MSG_NO_KEY } from './messages';
import type { EarningsCalendarQueuePort } from './queue-port';
import type { EarningsCalendarStore } from './store';

/** Dependencias de {@link EarningsCalendarStartup}. */
export interface EarningsCalendarStartupDeps {
  store: EarningsCalendarStore;
  queue: EarningsCalendarQueuePort;
  /** `true` si hay clave de Finnhub. */
  hasKey: boolean;
  logger: JobLogger;
  now: () => Date;
}

/**
 * Lo que hace el worker con el calendario de resultados al arrancar. Nunca lanza: cada paso se
 * registra si falla.
 *
 * - SIN clave de Finnhub (`FINNHUB_API_KEY`): ninguna petición. El calendario queda `unavailable` con
 *   un mensaje que dice cómo arreglarlo.
 * - CON clave: si quedó `unavailable` por falta de clave (y solo por eso) vuelve a `pending`; se deja
 *   registrado el job periódico (sin lanzarlo de más en cada reinicio) y se encola una pasada, que
 *   descarta sola el calendario si está al día.
 */
export class EarningsCalendarStartup {
  constructor(private readonly deps: EarningsCalendarStartupDeps) {}

  async run(): Promise<void> {
    const { store, queue, hasKey, logger, now } = this.deps;
    if (!hasKey) {
      logger.warn(
        'FINNHUB_API_KEY no está definida: el calendario de resultados no está disponible. ' +
          'Defínela en el .env y reinicia la aplicación',
      );
      await this.attempt('marcar el calendario de resultados como no disponible', () =>
        store.markUnavailable(MSG_NO_KEY, now()),
      );
      return;
    }

    await this.attempt(
      'recuperar el calendario de resultados que faltaba por la clave',
      async () => {
        if ((await store.restoreUnavailable(MSG_NO_KEY, now())) > 0) {
          logger.log(
            'Hay clave de Finnhub: el calendario de resultados vuelve a pendiente (no estaba ' +
              'disponible por falta de clave)',
          );
        }
      },
    );
    await this.attempt('registrar la descarga periódica del calendario de resultados', () =>
      queue.ensureScheduler(),
    );
    await this.attempt('encolar la pasada del calendario de resultados del arranque', async () => {
      await queue.enqueuePass();
    });
  }

  private async attempt(what: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.deps.logger.warn(`No se pudo ${what}: ${describeFinnhubError(error)}`);
    }
  }
}
