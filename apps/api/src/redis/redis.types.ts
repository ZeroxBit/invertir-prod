/**
 * Parte de ioredis que usan la API de comandos y el health. Interfaces mínimas (en lugar de la
 * clase `Redis`) para poder sustituirlas por una simulación en los tests.
 */
export interface RedisCommands {
  /** Estado de la conexión de ioredis: `ready` solo si se puede enviar comandos ya. */
  readonly status: string;
  ping(): Promise<string>;
  mget(...keys: string[]): Promise<Array<string | null>>;
}

/** Da el nombre real de un canal pub/sub en la base de datos de la conexión (ver `REDIS_CHANNEL_NAME`). */
export type ChannelName = (channel: string) => string;

/** Parte de ioredis que usa la suscripción a canales. */
export interface RedisSubscriber {
  subscribe(...channels: string[]): Promise<unknown>;
  on(event: 'message', listener: (channel: string, message: string) => void): unknown;
}

/** Parte de ioredis que usa el cierre ordenado. */
export interface RedisClosable {
  readonly status: string;
  quit(): Promise<unknown>;
  disconnect(): void;
}

/** `true` si la conexión está lista para enviar comandos (no conectando ni reconectando). */
export function isRedisReady(client: { readonly status: string }): boolean {
  return client.status === 'ready';
}
