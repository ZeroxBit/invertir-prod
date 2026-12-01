import { Inject, Injectable } from '@nestjs/common';

import { REDIS_COMMANDS } from './redis.constants';
import { isRedisReady, type RedisCommands } from './redis.types';

/** Tiempo máximo que se espera al `PING` en {@link RedisHealthService.isHealthy}. */
const HEALTH_CHECK_TIMEOUT_MS = 2000;

/** Comprobación de salud de Redis para `GET /health`. */
@Injectable()
export class RedisHealthService {
  constructor(@Inject(REDIS_COMMANDS) private readonly redis: RedisCommands) {}

  /**
   * Hace `PING`. Nunca lanza: devuelve `false` si hay un error o si no responde dentro del tiempo
   * límite. Con la conexión caída o reconectando responde `false` AL INSTANTE (sin esperar al
   * límite), para que `/health` conteste rápido aunque Redis no esté.
   */
  async isHealthy(timeoutMs: number = HEALTH_CHECK_TIMEOUT_MS): Promise<boolean> {
    if (!isRedisReady(this.redis)) {
      return false;
    }

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Tiempo de espera agotado')), timeoutMs);
    });
    const ping = this.redis.ping().then((reply) => reply === 'PONG');

    try {
      return await Promise.race([ping, timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      // Si gana el límite de tiempo, el PING puede rechazar más tarde: ya está gestionado.
      ping.catch(() => undefined);
    }
  }
}
