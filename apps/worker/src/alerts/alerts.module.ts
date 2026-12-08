import { Logger, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';

import type { WorkerConfig } from '../config/env.schema';
import { DATA_KIND_SETTING, dataKindOf } from '../data-kind/data-kind';
import { PrismaSettingsStore } from '../db/settings.store';
import { PrismaAlertEvaluationStore } from '../db/alert-evaluation.store';
import { ALERT_EVALUATOR, CLOCK, REDIS_CHANNELS, REDIS_CLIENT, WORKER_CONFIG } from '../constants';
import { describeError } from '../jobs/errors';
import { PrismaService } from '../prisma/prisma.service';
import type { RedisChannels } from '../redis/redis-options';
import { AlertEvaluator } from './alert-evaluator';
import { RedisNotificationPublisher } from './notification-publisher';

/**
 * Evaluador de alertas. Lo usa `JobsModule` para envolver el `QuoteSink`; lo único que depende del
 * mundo real (BD, Redis y el tipo de datos de la BD) se construye aquí.
 */
@Module({
  providers: [
    {
      provide: ALERT_EVALUATOR,
      inject: [PrismaService, REDIS_CLIENT, CLOCK, WORKER_CONFIG, REDIS_CHANNELS],
      useFactory: (
        prisma: PrismaService,
        redis: Redis,
        now: () => Date,
        config: WorkerConfig,
        channels: RedisChannels,
      ): AlertEvaluator => {
        const logger = new Logger('Alertas');
        const settings = new PrismaSettingsStore(prisma);
        const fallback = dataKindOf(config.marketDataProvider);
        return new AlertEvaluator({
          store: new PrismaAlertEvaluationStore(prisma, logger),
          publisher: new RedisNotificationPublisher(redis, channels.notifications),
          // El tipo de datos que registró la guarda de arranque; si no se puede leer, el del proveedor.
          isSimulated: async () => {
            try {
              const kind = await settings.get(DATA_KIND_SETTING);
              return (kind === 'mock' || kind === 'real' ? kind : fallback) === 'mock';
            } catch (error) {
              logger.warn(
                `No se pudo leer el tipo de datos de mercado (se usa el del proveedor): ${describeError(error)}`,
              );
              return fallback === 'mock';
            }
          },
          now,
          logger,
        });
      },
    },
  ],
  exports: [ALERT_EVALUATOR],
})
export class AlertsModule {}
