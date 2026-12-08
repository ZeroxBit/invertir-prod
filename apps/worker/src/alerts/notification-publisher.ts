import type { NotificationItem } from '@invertir/shared';

/** Publica los avisos de alertas disparadas para que la API los reenvíe por WebSocket. */
export interface NotificationPublisher {
  /** @throws Si no se pudo publicar (el aviso ya está en la BD: quien llama solo lo registra). */
  publish(item: NotificationItem): Promise<void>;
}

/** Parte de ioredis que usa el publicador. */
export interface PublishRedis {
  publish(channel: string, message: string): Promise<unknown>;
}

/** Cuánto se espera como mucho a Redis: un Redis caído no debe frenar el job de cotizaciones. */
export const PUBLISH_TIMEOUT_MS = 5000;

/**
 * {@link NotificationPublisher} sobre Redis: `PUBLISH <canal de avisos> <NotificationItem en JSON>`
 * (el canal lleva el índice de la conexión, ver `redisChannels`).
 */
export class RedisNotificationPublisher implements NotificationPublisher {
  constructor(
    private readonly redis: PublishRedis,
    private readonly channel: string,
    private readonly timeoutMs: number = PUBLISH_TIMEOUT_MS,
  ) {}

  async publish(item: NotificationItem): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Redis no respondió en ${this.timeoutMs} ms`)),
        this.timeoutMs,
      );
    });
    try {
      await Promise.race([this.redis.publish(this.channel, JSON.stringify(item)), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
