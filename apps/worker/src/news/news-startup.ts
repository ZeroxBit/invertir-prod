import type { JobLogger } from '../jobs/types';
import { describeNewsError } from './news-loader';
import { MSG_NO_KEY } from './messages';
import type { NewsQueuePort } from './queue-port';
import type { NewsStore } from './store';

/** Dependencias de {@link NewsStartup}. */
export interface NewsStartupDeps {
  store: NewsStore;
  queue: NewsQueuePort;
  /** `true` si hay clave de Finnhub. */
  hasKey: boolean;
  logger: JobLogger;
  now: () => Date;
}

/**
 * Lo que hace el worker con las noticias al arrancar. Nunca lanza: cada paso se registra si falla.
 *
 * - SIN clave de Finnhub (`FINNHUB_API_KEY`): ninguna petición. Las cuatro categorías generales quedan
 *   `unavailable` con un mensaje que dice cómo arreglarlo, y las solicitudes de valores que lleguen
 *   terminan igual (lo hace {@link NewsLoader}).
 * - CON clave: lo que quedó `unavailable` por falta de clave (y solo eso) vuelve a `pending`, para que
 *   se pida al momento; se deja registrado el job periódico de las categorías generales (sin lanzarlo
 *   de más en cada reinicio) y se encola una pasada, que descarta sola las categorías al día.
 */
export class NewsStartup {
  constructor(private readonly deps: NewsStartupDeps) {}

  async run(): Promise<void> {
    const { store, queue, hasKey, logger, now } = this.deps;
    if (!hasKey) {
      logger.warn(
        'FINNHUB_API_KEY no está definida: las noticias no están disponibles. Defínela en el ' +
          '.env y reinicia la aplicación',
      );
      await this.attempt('marcar las noticias como no disponibles', () =>
        store.markFeedsUnavailable(MSG_NO_KEY, now()),
      );
      return;
    }

    await this.attempt('recuperar las noticias que faltaban por la clave', async () => {
      const restored = await store.restoreUnavailable(MSG_NO_KEY, now());
      if (restored.feeds + restored.instruments > 0) {
        logger.log(
          `Hay clave de Finnhub: vuelven a pendientes ${restored.feeds} categorías y ` +
            `${restored.instruments} valores que no tenían noticias por falta de clave`,
        );
      }
    });
    await this.attempt('registrar la descarga periódica de noticias', () =>
      queue.ensureFeedsScheduler(),
    );
    await this.attempt('encolar la pasada de noticias del arranque', async () => {
      await queue.enqueueFeedsPass();
    });
  }

  private async attempt(what: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.deps.logger.warn(`No se pudo ${what}: ${describeNewsError(error)}`);
    }
  }
}
