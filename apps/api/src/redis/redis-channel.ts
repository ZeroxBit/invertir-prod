import { channelForDb } from '@invertir/shared';

import type { ChannelName } from './redis.types';

/**
 * Crea la función que da el nombre de un canal pub/sub según el índice de base de datos de una
 * conexión de Redis (`options.db` de ioredis, que sale de la `REDIS_URL`). El pub/sub de Redis no
 * distingue índices, así que cada uno usa su propio sufijo (ver `channelForDb`); el índice 0 conserva
 * los nombres de siempre. El índice se lee una sola vez: una conexión no cambia de base de datos.
 */
export function createChannelNamer(connection: { options?: { db?: number } }): ChannelName {
  const db = connection.options?.db;
  return (channel) => channelForDb(channel, db);
}
