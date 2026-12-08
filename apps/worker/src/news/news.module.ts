import { BullModule, getQueueToken } from '@nestjs/bullmq';
import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
} from '@nestjs/common';
import type { Queue } from 'bullmq';

import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import {
  CLOCK,
  FINNHUB_SOURCE,
  NEWS_FEEDS_RUNNER,
  NEWS_LOADER,
  NEWS_QUEUE,
  NEWS_QUEUE_PORT,
  NEWS_SOURCE,
  NEWS_STORE,
  REDIS_CHANNELS,
  WORKER_CONFIG,
} from '../constants';
import { FinnhubModule } from '../finnhub/finnhub.module';
import { describeError } from '../jobs/errors';
import { RedisChannelSubscription } from '../redis/channel-subscription';
import type { RedisChannels } from '../redis/redis-options';
import { NewsFeedsRunner } from './news-feeds';
import { NewsLoader } from './news-loader';
import { NewsStartup } from './news-startup';
import { PrismaNewsStore } from './news.store';
import { NewsProcessor } from './news.processor';
import { BullNewsQueue, NEWS_JOB_OPTIONS, type NewsQueuePort } from './queue-port';
import { NewsRequestWatcher } from './request-watcher';
import type { NewsSource } from './sources';
import type { NewsStore } from './store';

/**
 * Arranque de las noticias y vigilante de solicitudes de la API. Un servicio de Nest para tener los
 * ganchos de arranque y apagado.
 */
@Injectable()
export class NewsWatcherService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private watcher: NewsRequestWatcher | undefined;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(NEWS_STORE) private readonly store: NewsStore,
    @Inject(NEWS_SOURCE) private readonly source: NewsSource | null,
    @Inject(NEWS_QUEUE_PORT) private readonly queue: NewsQueuePort,
    @Inject(REDIS_CHANNELS) private readonly channels: RedisChannels,
    @Inject(CLOCK) private readonly now: () => Date,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const logger = new Logger('Noticias');
    await new NewsStartup({
      store: this.store,
      queue: this.queue,
      hasKey: this.source !== null,
      logger,
      now: this.now,
    }).run();

    this.watcher = new NewsRequestWatcher({
      subscription: new RedisChannelSubscription(
        this.config.redisUrl,
        this.channels.newsRequest,
        'worker-news',
      ),
      store: this.store,
      queue: this.queue,
      logger,
      now: this.now,
    });
    // No se espera a Redis: si está caído, la suscripción se completa cuando vuelva.
    this.watcher.start().catch((error: unknown) => {
      logger.warn(`No se pudo suscribir a las solicitudes de noticias: ${describeError(error)}`);
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.watcher?.stop();
  }
}

/**
 * Noticias (Fase 6A): cola `news` (concurrencia 1), descarga de las categorías generales cada
 * `NEWS_FEED_INTERVAL_MINUTES`, descarga bajo demanda de las de un valor y limpieza por retención.
 * Usa el MISMO cliente de Finnhub que los fundamentales (`FinnhubModule`: una sola instancia por
 * proceso, porque su limitador es por instancia). Funciona igual con `MARKET_DATA_PROVIDER=mock`: las
 * noticias siempre son reales.
 */
@Module({
  imports: [
    FinnhubModule,
    BullModule.registerQueue({ name: NEWS_QUEUE, defaultJobOptions: NEWS_JOB_OPTIONS }),
  ],
  providers: [
    PrismaNewsStore,
    { provide: NEWS_STORE, useExisting: PrismaNewsStore },
    {
      // El cliente de Finnhub compartido (`null` sin FINNHUB_API_KEY: no se hace ninguna petición).
      provide: NEWS_SOURCE,
      inject: [FINNHUB_SOURCE],
      useFactory: (finnhub: NewsSource | null): NewsSource | null => finnhub,
    },
    {
      provide: NEWS_QUEUE_PORT,
      inject: [getQueueToken(NEWS_QUEUE)],
      useFactory: (queue: Queue): NewsQueuePort => {
        const logger = new Logger('Noticias');
        queue.on(
          'error',
          throttle((error: unknown) => {
            logger.warn(
              `Error en la conexión de la cola de noticias con Redis: ${describeError(error)}`,
            );
          }, 30_000),
        );
        return new BullNewsQueue(queue);
      },
    },
    {
      provide: NEWS_LOADER,
      inject: [NEWS_STORE, NEWS_SOURCE, CLOCK],
      useFactory: (store: NewsStore, source: NewsSource | null, now: () => Date) =>
        new NewsLoader({ store, source, logger: new Logger('Noticias'), now }),
    },
    {
      provide: NEWS_FEEDS_RUNNER,
      inject: [NEWS_STORE, NEWS_SOURCE, CLOCK],
      useFactory: (store: NewsStore, source: NewsSource | null, now: () => Date) =>
        new NewsFeedsRunner({ store, source, logger: new Logger('Noticias'), now }),
    },
    NewsProcessor,
    NewsWatcherService,
  ],
})
export class NewsModule {}
