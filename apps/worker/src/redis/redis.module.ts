import { Global, Inject, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';

import { redactUrl } from '../common/redact';
import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import { REDIS_CHANNELS, REDIS_CLIENT, WORKER_CONFIG } from '../constants';
import { describeError } from '../jobs/errors';
import { parseRedisUrl, redisChannels, type RedisChannels } from './redis-options';

/** Cada cuánto como mucho se registra un error de conexión (ioredis emite uno por reintento). */
const ERROR_LOG_INTERVAL_MS = 30_000;

/**
 * Cliente de Redis del worker: caché de cotizaciones (`SET`), pub/sub (`PUBLISH`) y latido. BullMQ
 * abre sus propias conexiones a partir de las mismas opciones (ver `JobsModule`). También da los
 * nombres de los canales de pub/sub con el índice de esa conexión (`REDIS_CHANNELS`).
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): Redis => {
        const logger = new Logger('Redis');
        const client = new Redis({ ...parseRedisUrl(config.redisUrl), connectionName: 'worker' });
        // Sin un listener de 'error', ioredis lanzaría la excepción y tumbaría el proceso.
        client.on(
          'error',
          throttle((error: Error) => {
            logger.warn(
              `No se puede usar Redis (${redactUrl(config.redisUrl)}): ${describeError(error)}`,
            );
          }, ERROR_LOG_INTERVAL_MS),
        );
        return client;
      },
    },
    {
      // Nombres de los canales de pub/sub con el índice de la conexión (ver `redisChannels`).
      provide: REDIS_CHANNELS,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): RedisChannels => redisChannels(config.redisUrl),
    },
  ],
  exports: [REDIS_CLIENT, REDIS_CHANNELS],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Cierra la conexión al final del apagado, cuando el worker ya no tiene jobs en curso. */
  async onApplicationShutdown(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}
