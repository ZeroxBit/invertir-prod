import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Logger, Module } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { MarketDataProvider } from '@invertir/market-data';

import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import {
  CANDLE_STORE,
  CLOCK,
  INSTRUMENT_STORE,
  JOB_NAMES,
  JOB_QUEUE_PORT,
  JOB_RUNNER,
  MARKET_DATA_PROVIDER,
  QUEUE_NAME,
  QUOTE_STORE,
  REDIS_CLIENT,
  STOP_SIGNAL,
  TRACKING_STATE,
  WORKER_CONFIG,
} from '../constants';
import type { CandleStore, InstrumentStore, QuoteStore } from '../db/ports';
import { parseRedisUrl } from '../redis/redis-options';
import { FavoritesWatcherService } from '../tracking/favorites-watcher';
import type { TrackingState } from '../tracking/tracking-state';
import { TrackingService } from '../tracking/tracking.service';
import { describeError } from './errors';
import { BackfillHandler } from './handlers/backfill.handler';
import { CatalogSyncHandler } from './handlers/catalog-sync.handler';
import { DailySyncHandler } from './handlers/daily-sync.handler';
import { IntradaySyncHandler } from './handlers/intraday-sync.handler';
import { QuotesPollHandler } from './handlers/quotes-poll.handler';
import { JobRunner } from './job-runner';
import { JobsProcessor } from './jobs.processor';
import { JobsStartup } from './jobs.startup';
import { BullQueuePort, DEFAULT_JOB_OPTIONS, type JobQueuePort } from './queue-port';
import { RedisQuoteSink } from './quote-sink';
import { StopSignal } from './stop-signal';

/**
 * Cola `market-data` de BullMQ, su worker (concurrencia 1), los handlers de cada job y el arranque
 * que registra los jobs periódicos.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig) => ({ connection: parseRedisUrl(config.redisUrl) }),
    }),
    BullModule.registerQueue({ name: QUEUE_NAME, defaultJobOptions: DEFAULT_JOB_OPTIONS }),
  ],
  providers: [
    { provide: STOP_SIGNAL, useValue: new StopSignal() },
    {
      provide: JOB_QUEUE_PORT,
      inject: [getQueueToken(QUEUE_NAME)],
      useFactory: (queue: Queue): JobQueuePort => {
        const logger = new Logger('Cola');
        queue.on(
          'error',
          throttle((error: unknown) => {
            logger.warn(`Error en la conexión de la cola con Redis: ${describeError(error)}`);
          }, 30_000),
        );
        return new BullQueuePort(queue);
      },
    },
    {
      provide: JOB_RUNNER,
      inject: [
        TRACKING_STATE,
        MARKET_DATA_PROVIDER,
        INSTRUMENT_STORE,
        CANDLE_STORE,
        QUOTE_STORE,
        REDIS_CLIENT,
        JOB_QUEUE_PORT,
        STOP_SIGNAL,
        CLOCK,
      ],
      useFactory: (
        tracking: TrackingState,
        provider: MarketDataProvider,
        instruments: InstrumentStore,
        candles: CandleStore,
        quotes: QuoteStore,
        redis: Redis,
        queue: JobQueuePort,
        stop: StopSignal,
        now: () => Date,
      ): JobRunner => {
        const context = {
          logger: new Logger('Jobs'),
          now,
          isStopping: () => stop.requested,
        };
        const sink = new RedisQuoteSink(redis, quotes, now);
        return new JobRunner(
          {
            [JOB_NAMES.catalogSync]: new CatalogSyncHandler({
              ...context,
              provider,
              instruments,
              getTrackedSymbols: () => tracking.symbols,
              enqueue: (name, data) => queue.add(name, data),
            }),
            [JOB_NAMES.backfill]: new BackfillHandler({ ...context, provider, candles }),
            [JOB_NAMES.quotesPoll]: new QuotesPollHandler({
              ...context,
              provider,
              instruments,
              quotes,
              getStaleAfterSeconds: () => tracking.quoteIntervalSeconds,
              sink,
            }),
            [JOB_NAMES.intradaySync]: new IntradaySyncHandler({
              ...context,
              provider,
              instruments,
              candles,
            }),
            [JOB_NAMES.dailySync]: new DailySyncHandler({
              ...context,
              provider,
              instruments,
              candles,
              sink,
            }),
          },
          context.logger,
        );
      },
    },
    TrackingService,
    FavoritesWatcherService,
    JobsProcessor,
    JobsStartup,
  ],
})
export class JobsModule {}
