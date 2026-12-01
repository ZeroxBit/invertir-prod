import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { RedisHealthService } from './redis-health.service';
import { REDIS_COMMANDS, REDIS_SUBSCRIBER } from './redis.constants';
import { createRedisClient } from './redis.factory';
import type { RedisClosable } from './redis.types';

/** Cuánto se espera a `QUIT` antes de cortar la conexión a la fuerza. */
const QUIT_TIMEOUT_MS = 1000;

/** Cierra una conexión: `QUIT` si está lista (con un límite de tiempo) y, si no, la corta. */
export async function closeRedis(client: RedisClosable): Promise<void> {
  if (client.status === 'ready') {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        client.quit(),
        new Promise((resolve) => {
          timer = setTimeout(resolve, QUIT_TIMEOUT_MS);
        }),
      ]);
    } catch {
      // Se corta justo debajo.
    } finally {
      clearTimeout(timer);
    }
  }
  client.disconnect();
}

/**
 * Conexiones de Redis de la API: una para comandos (`GET` del estado inicial y `PING` del health)
 * y otra, dedicada, para `SUBSCRIBE` (ver `RealtimeModule`).
 *
 * La API arranca aunque Redis esté caído: las conexiones se crean sin esperar y reconectan solas.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_COMMANDS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createRedisClient(config.get('REDIS_URL', { infer: true }), 'commands'),
    },
    {
      provide: REDIS_SUBSCRIBER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createRedisClient(config.get('REDIS_URL', { infer: true }), 'subscriber'),
    },
    RedisHealthService,
  ],
  exports: [REDIS_COMMANDS, REDIS_SUBSCRIBER, RedisHealthService],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(
    @Inject(REDIS_COMMANDS) private readonly commands: RedisClosable,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: RedisClosable,
  ) {}

  /** Cierra las dos conexiones al apagar la API. */
  async onApplicationShutdown(): Promise<void> {
    await Promise.all([closeRedis(this.commands), closeRedis(this.subscriber)]);
  }
}
