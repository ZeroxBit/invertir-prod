import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { NOTIFICATIONS_CHANNEL } from '@invertir/shared';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_CHANNEL_NAME, REDIS_SUBSCRIBER } from '../redis/redis.constants';
import type { ChannelName, RedisSubscriber } from '../redis/redis.types';
import { parseNotificationJson } from './notification-parser';
import { RealtimeGateway } from './realtime.gateway';

/** Cada cuánto como mucho se avisa de mensajes descartados. */
const WARN_INTERVAL_MS = 10_000;

/**
 * Puente entre Redis y los clientes para los avisos de alertas: se suscribe al canal `notifications`
 * (por el que el worker publica cada alerta disparada; con el sufijo del índice de la base de datos
 * si no es la 0, ver `channelForDb`) con la conexión dedicada y reenvía cada aviso
 * a TODOS los clientes conectados (no hay usuarios que distinguir).
 *
 * Los mensajes que no tienen la forma de un `NotificationItem` se descartan con un aviso (limitado).
 */
@Injectable()
export class NotificationFeedService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Realtime');
  private discarded = 0;
  private shuttingDown = false;
  /** Nombre del canal en la base de datos de la conexión (con sufijo si no es la 0). */
  private readonly channel: string;
  private readonly warnDiscarded = throttle(() => {
    this.logger.warn(
      `Se descartaron ${this.discarded} mensaje(s) del canal "${this.channel}" que no son un aviso válido`,
    );
    this.discarded = 0;
  }, WARN_INTERVAL_MS);

  constructor(
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: RedisSubscriber,
    private readonly gateway: RealtimeGateway,
    @Inject(REDIS_CHANNEL_NAME) channelName: ChannelName,
  ) {
    this.channel = channelName(NOTIFICATIONS_CHANNEL);
  }

  /** Empieza a escuchar. No espera a Redis: ioredis repite el `SUBSCRIBE` solo tras cada reconexión. */
  onApplicationBootstrap(): void {
    this.subscriber.on('message', (channel, message) => {
      if (channel === this.channel) this.handleMessage(message);
    });
    this.subscriber.subscribe(this.channel).catch((error: unknown) => {
      // Al apagar, cerrar la conexión rechaza el SUBSCRIBE pendiente: no es un fallo.
      if (this.shuttingDown) return;
      this.logger.error(`No se pudo suscribir al canal "${this.channel}": ${describeError(error)}`);
    });
  }

  /** Antes de que `RedisModule` cierre las conexiones: lo que falle a partir de ahora es esperado. */
  beforeApplicationShutdown(): void {
    this.shuttingDown = true;
  }

  /** Procesa un mensaje del canal: lo valida y lo difunde. Nunca lanza. */
  handleMessage(message: string): void {
    const notification = parseNotificationJson(message);
    if (notification === null) {
      this.discarded++;
      this.warnDiscarded();
      return;
    }
    try {
      this.gateway.broadcastNotification(notification);
    } catch (error) {
      this.logger.error(`No se pudo difundir el aviso ${notification.id}: ${describeError(error)}`);
    }
  }
}
