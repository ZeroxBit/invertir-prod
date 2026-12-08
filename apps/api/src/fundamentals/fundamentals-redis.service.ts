import { Inject, Injectable, Logger } from '@nestjs/common';
import { FUNDAMENTALS_REQUEST_CHANNEL, type FundamentalsRequest } from '@invertir/shared';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_CHANNEL_NAME, REDIS_COMMANDS } from '../redis/redis.constants';
import { isRedisReady, type ChannelName } from '../redis/redis.types';

/** Parte de ioredis que usan los fundamentales. */
export interface FundamentalsRedis {
  readonly status: string;
  publish(channel: string, message: string): Promise<number>;
}

/** Cada cuánto como mucho se avisa de un fallo de Redis. */
const WARN_INTERVAL_MS = 30_000;

/**
 * Avisa al worker de que hay que cargar los fundamentales de una acción (`PUBLISH
 * fundamentals-request`). La BD es la fuente de verdad (la solicitud ya está escrita en
 * `fundamentals_status`); Redis solo avisa para que el worker no tenga que esperar a su próximo
 * repaso. NUNCA lanza: con Redis caído o lento la petición sigue adelante y se registra un aviso
 * (con límite de frecuencia).
 */
@Injectable()
export class FundamentalsRedisService {
  private readonly logger = new Logger('Fundamentales');
  private readonly warn = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudo avisar al worker de una solicitud de fundamentales (la verá en su próximo repaso): ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);

  /** Nombre del canal en la base de datos de la conexión (con sufijo si no es la 0). */
  private readonly channel: string;

  constructor(
    @Inject(REDIS_COMMANDS) private readonly redis: FundamentalsRedis,
    @Inject(REDIS_CHANNEL_NAME) channelName: ChannelName,
  ) {
    this.channel = channelName(FUNDAMENTALS_REQUEST_CHANNEL);
  }

  /** Publica la solicitud. Devuelve `true` si se publicó. */
  async publishRequest(request: FundamentalsRequest): Promise<boolean> {
    if (!isRedisReady(this.redis)) {
      this.warn(new Error('la conexión con Redis no está lista'));
      return false;
    }
    try {
      await this.redis.publish(this.channel, JSON.stringify(request));
      return true;
    } catch (error) {
      this.warn(error);
      return false;
    }
  }
}
