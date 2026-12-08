import { Inject, Injectable, Logger } from '@nestjs/common';
import { TRACKING_CHANNEL, type TrackingEvent, type TrackingReason } from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_CHANNEL_NAME, REDIS_COMMANDS } from '../redis/redis.constants';
import { isRedisReady, type ChannelName } from '../redis/redis.types';

/** Parte de ioredis que usa el aviso de seguimiento. */
export interface TrackingRedis {
  readonly status: string;
  publish(channel: string, message: string): Promise<number>;
}

/** Cada cuánto como mucho se avisa de un fallo de Redis. */
const WARN_INTERVAL_MS = 30_000;

/**
 * Avisa al worker (`PUBLISH tracking`) de que cambió algo que afecta a los instrumentos que hay que
 * seguir: las operaciones del portafolio o las alertas. La BD es la fuente de verdad: el aviso solo
 * hace que el worker la relea sin esperar a su próximo repaso.
 *
 * NUNCA lanza: cuando se llama, la operación ya está guardada. Con Redis caído o lento solo se
 * registra un aviso (con límite de frecuencia) y la petición sigue.
 */
@Injectable()
export class TrackingRedisService {
  private readonly logger = new Logger('Seguimiento');
  private readonly warnPublish = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudo avisar al worker del cambio (el worker lo verá en su próximo repaso): ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);

  /** Nombre del canal en la base de datos de la conexión (con sufijo si no es la 0). */
  private readonly channel: string;

  constructor(
    @Inject(REDIS_COMMANDS) private readonly redis: TrackingRedis,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(REDIS_CHANNEL_NAME) channelName: ChannelName,
  ) {
    this.channel = channelName(TRACKING_CHANNEL);
  }

  /** Publica un {@link TrackingEvent} del motivo indicado. Devuelve `true` si se publicó. */
  async publish(reason: TrackingReason): Promise<boolean> {
    // Con Redis caído no se espera: la conexión rechazaría el comando tras un reintento.
    if (!isRedisReady(this.redis)) {
      this.warnPublish(new Error('la conexión con Redis no está lista'));
      return false;
    }
    const event: TrackingEvent = { reason, at: this.now().toISOString() };
    try {
      await this.redis.publish(this.channel, JSON.stringify(event));
      return true;
    } catch (error) {
      this.warnPublish(error);
      return false;
    }
  }
}
