import type { RedisOptions } from 'ioredis';

/**
 * Convierte una `REDIS_URL` (`redis://[usuario:clave@]host[:puerto][/indice]`, o `rediss://` con
 * TLS) en opciones de ioredis. BullMQ no admite una URL en `connection`, y así el índice de base
 * de datos (`/1`) llega tanto a BullMQ como al cliente propio.
 *
 * @throws {Error} Si la URL no es de Redis o el índice de base de datos no es un entero.
 */
export function parseRedisUrl(value: string): RedisOptions {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('REDIS_URL no es una URL válida');
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error('REDIS_URL debe empezar por redis:// o rediss://');
  }

  const options: RedisOptions = {
    host: url.hostname,
    port: url.port === '' ? 6379 : Number(url.port),
  };
  if (url.username !== '') options.username = decodeURIComponent(url.username);
  if (url.password !== '') options.password = decodeURIComponent(url.password);

  const path = url.pathname.replace(/^\//, '');
  if (path !== '') {
    const db = Number(path);
    if (!Number.isInteger(db) || db < 0) {
      throw new Error(
        'REDIS_URL: el índice de la base de datos debe ser un entero (por ejemplo, /1)',
      );
    }
    options.db = db;
  }
  if (url.protocol === 'rediss:') options.tls = {};
  return options;
}
