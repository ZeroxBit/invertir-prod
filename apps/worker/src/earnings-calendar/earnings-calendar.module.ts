import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { throttle } from '../common/throttle';
import {
  CLOCK,
  EARNINGS_CALENDAR_QUEUE,
  EARNINGS_CALENDAR_QUEUE_PORT,
  EARNINGS_CALENDAR_RUNNER,
  EARNINGS_CALENDAR_SOURCE,
  EARNINGS_CALENDAR_STORE,
  FINNHUB_SOURCE,
} from '../constants';
import { FinnhubModule } from '../finnhub/finnhub.module';
import { describeError } from '../jobs/errors';
import { EarningsCalendarRunner } from './earnings-calendar-sync';
import { EarningsCalendarStartup } from './earnings-calendar-startup';
import { PrismaEarningsCalendarStore } from './earnings-calendar.store';
import { EarningsCalendarProcessor } from './earnings-calendar.processor';
import {
  BullEarningsCalendarQueue,
  EARNINGS_CALENDAR_JOB_OPTIONS,
  type EarningsCalendarQueuePort,
} from './queue-port';
import type { EarningsCalendarSource } from './sources';
import type { EarningsCalendarStore } from './store';

/**
 * Arranque del calendario de resultados. Un servicio de Nest para tener el gancho de arranque. No
 * hay solicitudes de la API que vigilar: el calendario se descarga solo, cada hora.
 */
@Injectable()
export class EarningsCalendarStartupService implements OnApplicationBootstrap {
  constructor(
    @Inject(EARNINGS_CALENDAR_STORE) private readonly store: EarningsCalendarStore,
    @Inject(EARNINGS_CALENDAR_SOURCE) private readonly source: EarningsCalendarSource | null,
    @Inject(EARNINGS_CALENDAR_QUEUE_PORT) private readonly queue: EarningsCalendarQueuePort,
    @Inject(CLOCK) private readonly now: () => Date,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await new EarningsCalendarStartup({
      store: this.store,
      queue: this.queue,
      hasKey: this.source !== null,
      logger: new Logger('Calendario'),
      now: this.now,
    }).run();
  }
}

/**
 * Calendario de resultados (Fase 6B): cola `earnings-calendar` (concurrencia 1) y descarga cada
 * `EARNINGS_CALENDAR_REFRESH_MINUTES` de la ventana de hace 21 días a dentro de 91, en trozos
 * adaptativos. Usa el MISMO cliente de Finnhub que los fundamentales y las noticias (`FinnhubModule`:
 * una sola instancia por proceso, porque su limitador es por instancia). Funciona igual con
 * `MARKET_DATA_PROVIDER=mock`: el calendario siempre es real.
 */
@Module({
  imports: [
    FinnhubModule,
    BullModule.registerQueue({
      name: EARNINGS_CALENDAR_QUEUE,
      defaultJobOptions: EARNINGS_CALENDAR_JOB_OPTIONS,
    }),
  ],
  providers: [
    PrismaEarningsCalendarStore,
    { provide: EARNINGS_CALENDAR_STORE, useExisting: PrismaEarningsCalendarStore },
    {
      // El cliente de Finnhub compartido (`null` sin FINNHUB_API_KEY: no se hace ninguna petición).
      provide: EARNINGS_CALENDAR_SOURCE,
      inject: [FINNHUB_SOURCE],
      useFactory: (finnhub: EarningsCalendarSource | null): EarningsCalendarSource | null =>
        finnhub,
    },
    {
      provide: EARNINGS_CALENDAR_QUEUE_PORT,
      inject: [getQueueToken(EARNINGS_CALENDAR_QUEUE)],
      useFactory: (queue: Queue): EarningsCalendarQueuePort => {
        const logger = new Logger('Calendario');
        queue.on(
          'error',
          throttle((error: unknown) => {
            logger.warn(
              `Error en la conexión de la cola del calendario de resultados con Redis: ${describeError(error)}`,
            );
          }, 30_000),
        );
        return new BullEarningsCalendarQueue(queue);
      },
    },
    {
      provide: EARNINGS_CALENDAR_RUNNER,
      inject: [EARNINGS_CALENDAR_STORE, EARNINGS_CALENDAR_SOURCE, CLOCK],
      useFactory: (
        store: EarningsCalendarStore,
        source: EarningsCalendarSource | null,
        now: () => Date,
      ) => new EarningsCalendarRunner({ store, source, logger: new Logger('Calendario'), now }),
    },
    EarningsCalendarProcessor,
    EarningsCalendarStartupService,
  ],
})
export class EarningsCalendarModule {}
