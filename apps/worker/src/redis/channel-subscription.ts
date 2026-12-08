import { Redis } from 'ioredis';

import { parseRedisUrl } from './redis-options';

/** Manejadores de una suscripción a un canal de Redis. */
export interface ChannelHandlers {
  /** Recibe cada mensaje en bruto. */
  onMessage(raw: string): void;
  /** Se llama cada vez que la conexión se restablece tras una caída (no en la primera conexión). */
  onReconnect(): void;
  onError(error: unknown): void;
}

/** Suscripción a un canal de Redis pub/sub. */
export interface ChannelSubscription {
  start(handlers: ChannelHandlers): Promise<void>;
  /** Cierra la conexión. */
  stop(): Promise<void>;
}

/**
 * {@link ChannelSubscription} sobre una conexión de ioredis dedicada (`SUBSCRIBE <canal>`). Si Redis
 * se cae, ioredis reconecta y se vuelve a suscribir solo; aquí solo se avisa con `onReconnect` de
 * que pudo perderse algún mensaje.
 */
export class RedisChannelSubscription implements ChannelSubscription {
  private client: Redis | undefined;

  /**
   * @param channel Canal al que suscribirse.
   * @param connectionName Nombre de la conexión en `CLIENT LIST` (los tests usan uno propio).
   */
  constructor(
    private readonly redisUrl: string,
    private readonly channel: string,
    private readonly connectionName: string,
  ) {}

  async start(handlers: ChannelHandlers): Promise<void> {
    const client = new Redis({
      ...parseRedisUrl(this.redisUrl),
      connectionName: this.connectionName,
      // Una conexión en modo suscriptor no puede dar error por reintentos de comandos: espera a Redis.
      maxRetriesPerRequest: null,
    });
    this.client = client;
    let connections = 0;
    client.on('message', (channel: string, message: string) => {
      if (channel === this.channel) handlers.onMessage(message);
    });
    client.on('ready', () => {
      connections++;
      if (connections > 1) handlers.onReconnect();
    });
    client.on('error', (error: Error) => handlers.onError(error));
    await client.subscribe(this.channel);
  }

  async stop(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    if (!client) return;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
}
