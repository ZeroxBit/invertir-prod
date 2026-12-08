import { FinnhubClient, SecClient } from '@invertir/fundamentals';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Logger, Module } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import {
  CLOCK,
  FINNHUB_SOURCE,
  FUNDAMENTALS_DAILY_CHECK,
  FUNDAMENTALS_LOADER,
  FUNDAMENTALS_QUEUE,
  FUNDAMENTALS_QUEUE_PORT,
  FUNDAMENTALS_STORE,
  SEC_SOURCE,
  WORKER_CONFIG,
} from '../constants';
import { describeError } from '../jobs/errors';
import { FundamentalsDailyCheck } from './daily-check';
import { FundamentalsLoader } from './fundamentals-loader';
import { FundamentalsProcessor } from './fundamentals.processor';
import { PrismaFundamentalsStore } from './fundamentals.store';
import {
  BullFundamentalsQueue,
  FUNDAMENTALS_JOB_OPTIONS,
  type FundamentalsQueuePort,
} from './queue-port';
import { FundamentalsWatcherService } from './request-watcher';
import type { FinnhubSource, SecSource } from './sources';
import type { FundamentalsStore } from './store';

/**
 * Fundamentales de las acciones (Fase 4): cola `fundamentals` (concurrencia 1), cargador de la SEC
 * y Finnhub, comprobación diaria y vigilante de solicitudes de la API. Funciona igual con
 * `MARKET_DATA_PROVIDER=mock`: los fundamentales siempre son reales.
 */
@Module({
  imports: [
    BullModule.registerQueue({
      name: FUNDAMENTALS_QUEUE,
      defaultJobOptions: FUNDAMENTALS_JOB_OPTIONS,
    }),
  ],
  providers: [
    PrismaFundamentalsStore,
    { provide: FUNDAMENTALS_STORE, useExisting: PrismaFundamentalsStore },
    {
      // `null` sin SEC_USER_AGENT: las solicitudes terminan en `unavailable` sin salir a la red.
      provide: SEC_SOURCE,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): SecSource | null =>
        config.secUserAgent ? new SecClient({ userAgent: config.secUserAgent }) : null,
    },
    {
      // `null` sin FINNHUB_API_KEY: se omite la parte de Finnhub.
      provide: FINNHUB_SOURCE,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): FinnhubSource | null =>
        config.finnhubApiKey ? new FinnhubClient({ apiKey: config.finnhubApiKey }) : null,
    },
    {
      provide: FUNDAMENTALS_QUEUE_PORT,
      inject: [getQueueToken(FUNDAMENTALS_QUEUE)],
      useFactory: (queue: Queue): FundamentalsQueuePort => {
        const logger = new Logger('Fundamentales');
        queue.on(
          'error',
          throttle((error: unknown) => {
            logger.warn(
              `Error en la conexión de la cola de fundamentales con Redis: ${describeError(error)}`,
            );
          }, 30_000),
        );
        return new BullFundamentalsQueue(queue);
      },
    },
    {
      provide: FUNDAMENTALS_LOADER,
      inject: [FUNDAMENTALS_STORE, SEC_SOURCE, FINNHUB_SOURCE, CLOCK],
      useFactory: (
        store: FundamentalsStore,
        sec: SecSource | null,
        finnhub: FinnhubSource | null,
        now: () => Date,
      ) =>
        new FundamentalsLoader({ store, sec, finnhub, logger: new Logger('Fundamentales'), now }),
    },
    {
      provide: FUNDAMENTALS_DAILY_CHECK,
      inject: [FUNDAMENTALS_STORE, SEC_SOURCE, FINNHUB_SOURCE, FUNDAMENTALS_QUEUE_PORT, CLOCK],
      useFactory: (
        store: FundamentalsStore,
        sec: SecSource | null,
        finnhub: FinnhubSource | null,
        queue: FundamentalsQueuePort,
        now: () => Date,
      ) =>
        new FundamentalsDailyCheck({
          store,
          sec,
          finnhub,
          queue,
          logger: new Logger('Fundamentales'),
          now,
        }),
    },
    FundamentalsProcessor,
    FundamentalsWatcherService,
  ],
})
export class FundamentalsModule {}
