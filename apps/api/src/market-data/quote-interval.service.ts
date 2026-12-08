import { Inject, Injectable, Logger } from '@nestjs/common';
import { WORKER_QUOTE_INTERVAL_KEY } from '@invertir/shared';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { parseQuoteInterval } from '../favorites/favorites-redis.service';
import { REDIS_COMMANDS } from '../redis/redis.constants';
import { isRedisReady } from '../redis/redis.types';

/** Parte de ioredis que usa la lectura del intervalo. */
export interface QuoteIntervalRedis {
  readonly status: string;
  get(key: string): Promise<string | null>;
}

/** Cada cuánto como mucho se avisa de un fallo de Redis. */
const WARN_INTERVAL_MS = 30_000;

/**
 * Cada cuántos segundos actualiza el worker las cotizaciones (y por tanto evalúa las alertas): lo
 * publica él en Redis. NUNCA lanza: con Redis caído, o sin valor, es `null`.
 */
@Injectable()
export class QuoteIntervalService {
  private readonly logger = new Logger('Intervalo');
  private readonly warnRead = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudo leer el intervalo de sondeo del worker en Redis: ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);

  constructor(@Inject(REDIS_COMMANDS) private readonly redis: QuoteIntervalRedis) {}

  /** Intervalo de sondeo en segundos, o `null` si no existe, no es un número positivo o Redis no responde. */
  async read(): Promise<number | null> {
    if (!isRedisReady(this.redis)) return null;
    try {
      return parseQuoteInterval(await this.redis.get(WORKER_QUOTE_INTERVAL_KEY));
    } catch (error) {
      this.warnRead(error);
      return null;
    }
  }
}
