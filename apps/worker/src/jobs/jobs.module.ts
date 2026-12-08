import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Logger, Module } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { MarketDataProvider } from '@invertir/market-data';

import { AlertEvaluator } from '../alerts/alert-evaluator';
import { AlertsModule } from '../alerts/alerts.module';
import { EvaluatingQuoteSink } from '../alerts/evaluating-quote-sink';
import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import {
  ALERT_EVALUATOR,
  CANDLE_STORE,
  CATALOG_KIND_STORE,
  CLOCK,
  DAILY_SYNC_MARKER,
  INSTRUMENT_STORE,
  JOB_NAMES,
  JOB_QUEUE_PORT,
  JOB_RUNNER,
  MARKET_DATA_PROVIDER,
  PORTFOLIO_STORE,
  QUEUE_NAME,
  QUOTE_STORE,
  REDIS_CHANNELS,
  REDIS_CLIENT,
  STOP_SIGNAL,
  TRACKING_STATE,
  WORKER_CONFIG,
} from '../constants';
import { SettingsCatalogKindStore, type CatalogKindStore } from '../data-kind/catalog-kind';
import { dataKindOf } from '../data-kind/data-kind';
import type { CandleStore, InstrumentStore, PortfolioStore, QuoteStore } from '../db/ports';
import { PrismaSettingsStore } from '../db/settings.store';
import { PrismaService } from '../prisma/prisma.service';
import { parseRedisUrl, type RedisChannels } from '../redis/redis-options';
import { TrackingWatcherService } from '../tracking/tracking-watcher';
import type { TrackingState } from '../tracking/tracking-state';
import { TrackingService } from '../tracking/tracking.service';
import { describeError } from './errors';
import { RedisDailySyncMarker, type DailySyncMarker } from './daily-sync-marker';
import { RedisHistoryRetryGuard } from './history-retry-guard';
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
    AlertsModule,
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
      // Con qué tipo de datos se sincronizó el catálogo por última vez (`app_settings`).
      provide: CATALOG_KIND_STORE,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): CatalogKindStore =>
        new SettingsCatalogKindStore(new PrismaSettingsStore(prisma), new Logger('Catálogo')),
    },
    {
      provide: DAILY_SYNC_MARKER,
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis): DailySyncMarker =>
        new RedisDailySyncMarker(redis, new Logger('Jobs')),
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
        ALERT_EVALUATOR,
        TrackingService,
        PORTFOLIO_STORE,
        REDIS_CHANNELS,
        DAILY_SYNC_MARKER,
        WORKER_CONFIG,
        CATALOG_KIND_STORE,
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
        evaluator: AlertEvaluator,
        tracker: TrackingService,
        portfolio: PortfolioStore,
        channels: RedisChannels,
        marker: DailySyncMarker,
        config: WorkerConfig,
        catalogKind: CatalogKindStore,
      ): JobRunner => {
        const context = {
          logger: new Logger('Jobs'),
          now,
          isStopping: () => stop.requested,
        };
        // Un solo punto de evaluación de alertas: tras escribir cada cotización, venga de `quotes-poll`
        // o de la cotización diaria de los ETF irlandeses.
        // Un solo freno de reintentos para `backfill` y `daily-sync` (mismo contador por símbolo).
        const retryGuard = new RedisHistoryRetryGuard(redis, context.logger);
        const sink = new EvaluatingQuoteSink(
          new RedisQuoteSink(redis, quotes, now, channels.quotes),
          evaluator,
          context.logger,
        );
        return new JobRunner(
          {
            [JOB_NAMES.catalogSync]: new CatalogSyncHandler({
              ...context,
              provider,
              instruments,
              getTrackedSymbols: () => tracking.symbols,
              enqueue: (name, data) => queue.add(name, data),
              recalculateTracking: () => tracker.recalculate('catalog-sync'),
              catalogKind,
              dataKind: dataKindOf(config.marketDataProvider),
            }),
            [JOB_NAMES.backfill]: new BackfillHandler({
              ...context,
              provider,
              candles,
              getDailyOnlySymbols: () => tracking.dailyOnly,
              getHistoryOnlySymbols: () => tracking.historyOnly,
              portfolio,
              retryGuard,
            }),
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
              getDailyOnlySymbols: () => tracking.dailyOnly,
              marker,
              dataKind: dataKindOf(config.marketDataProvider),
              retryGuard,
            }),
          },
          context.logger,
        );
      },
    },
    TrackingService,
    TrackingWatcherService,
    JobsProcessor,
    JobsStartup,
  ],
})
export class JobsModule {}
