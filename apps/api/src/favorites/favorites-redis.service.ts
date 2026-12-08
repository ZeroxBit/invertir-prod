import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  FAVORITES_CHANNEL,
  WORKER_QUOTE_INTERVAL_KEY,
  type FavoritesEvent,
} from '@invertir/shared';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_CHANNEL_NAME, REDIS_COMMANDS } from '../redis/redis.constants';
import { isRedisReady, type ChannelName } from '../redis/redis.types';

/** Parte de ioredis que usan los favoritos. */
export interface FavoritesRedis {
  readonly status: string;
  get(key: string): Promise<string | null>;
  publish(channel: string, message: string): Promise<number>;
}

/** Cada cuánto como mucho se avisa de un fallo de Redis (publicar o leer). */
const WARN_INTERVAL_MS = 30_000;

/**
 * Lo que los favoritos hacen con Redis: avisar al worker de cada cambio (`PUBLISH favorites`) y
 * leer el intervalo de sondeo que publica el worker. NUNCA lanza: con Redis caído o lento, la
 * operación de favoritos sigue adelante y solo se registra un aviso (con límite de frecuencia).
 */
@Injectable()
export class FavoritesRedisService {
  private readonly logger = new Logger('Favoritos');
  private readonly warnPublish = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudo avisar al worker del cambio en los favoritos (el worker lo verá en su próximo repaso): ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);
  private readonly warnRead = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudo leer el intervalo de sondeo del worker en Redis: ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);

  /** Nombre del canal en la base de datos de la conexión (con sufijo si no es la 0). */
  private readonly channel: string;

  constructor(
    @Inject(REDIS_COMMANDS) private readonly redis: FavoritesRedis,
    @Inject(REDIS_CHANNEL_NAME) channelName: ChannelName,
  ) {
    this.channel = channelName(FAVORITES_CHANNEL);
  }

  /** Publica un cambio en el canal `favorites` (de la base de datos de la conexión). Devuelve `true` si se publicó. */
  async publish(event: FavoritesEvent): Promise<boolean> {
    // Con Redis caído no se espera: la conexión rechazaría el comando tras un reintento.
    if (!isRedisReady(this.redis)) {
      this.warnPublish(new Error('la conexión con Redis no está lista'));
      return false;
    }
    try {
      await this.redis.publish(this.channel, JSON.stringify(event));
      return true;
    } catch (error) {
      this.warnPublish(error);
      return false;
    }
  }

  /**
   * Intervalo actual de sondeo de cotizaciones del worker, en segundos, o `null` si no existe, no es
   * un número positivo o Redis no responde.
   */
  async readQuoteInterval(): Promise<number | null> {
    if (!isRedisReady(this.redis)) return null;
    try {
      return parseQuoteInterval(await this.redis.get(WORKER_QUOTE_INTERVAL_KEY));
    } catch (error) {
      this.warnRead(error);
      return null;
    }
  }
}

/** Interpreta el valor de Redis: un número decimal positivo y finito (`"900"`, `"37.5"`), o `null`. */
export function parseQuoteInterval(value: string | null): number | null {
  if (value === null || !/^\d+(\.\d+)?$/.test(value.trim())) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}
