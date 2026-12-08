import {
  FAVORITES_CHANNEL,
  FUNDAMENTALS_REQUEST_CHANNEL,
  NEWS_REQUEST_CHANNEL,
  NOTIFICATIONS_CHANNEL,
  QUOTES_CHANNEL,
  TRACKING_CHANNEL,
  channelForDb,
} from '@invertir/shared';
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

/** Nombres reales de los canales de pub/sub que usa el worker, para el índice de su conexión a Redis. */
export interface RedisChannels {
  /** Cotizaciones nuevas (el worker publica; la API reenvía por WebSocket). */
  quotes: string;
  /** Alertas disparadas (el worker publica; la API reenvía por WebSocket). */
  notifications: string;
  /** Cambios en los favoritos (la API publica; el worker recalcula el seguimiento). */
  favorites: string;
  /** Cambios en las operaciones o las alertas (la API publica; el worker recalcula el seguimiento). */
  tracking: string;
  /** Solicitudes de datos fundamentales (la API publica; el worker las encola). */
  fundamentalsRequest: string;
  /** Solicitudes de noticias de un valor (la API publica; el worker las encola). */
  newsRequest: string;
}

/**
 * Canales de pub/sub para la `REDIS_URL` dada. El pub/sub de Redis NO distingue índices de base de
 * datos: un `PUBLISH quotes` en el índice 1 lo recibe quien escuche `quotes` en el 0. Por eso cada
 * índice distinto de 0 usa sus propios nombres (`quotes:db1`; ver `channelForDb`), y el índice 0 (o
 * una URL sin índice) conserva los de siempre. Este es el ÚNICO sitio donde el worker calcula esos
 * nombres: todo lo que publica o escucha los recibe de aquí.
 */
export function redisChannels(redisUrl: string): RedisChannels {
  const { db } = parseRedisUrl(redisUrl);
  return {
    quotes: channelForDb(QUOTES_CHANNEL, db),
    notifications: channelForDb(NOTIFICATIONS_CHANNEL, db),
    favorites: channelForDb(FAVORITES_CHANNEL, db),
    tracking: channelForDb(TRACKING_CHANNEL, db),
    fundamentalsRequest: channelForDb(FUNDAMENTALS_REQUEST_CHANNEL, db),
    newsRequest: channelForDb(NEWS_REQUEST_CHANNEL, db),
  };
}
