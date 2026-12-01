import { Logger } from '@nestjs/common';
import { Redis, type RedisOptions } from 'ioredis';

import { describeError, redactUrl } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_COMMAND_TIMEOUT_MS, REDIS_ERROR_LOG_INTERVAL_MS } from './redis.constants';

/** Para qué se usa una conexión: cambia cómo se comporta ante un Redis caído. */
export type RedisRole = 'commands' | 'subscriber';

const ROLE_LABELS: Record<RedisRole, string> = {
  commands: 'comandos',
  subscriber: 'suscripción',
};

const ROLE_OPTIONS: Record<RedisRole, RedisOptions> = {
  // Los comandos fallan pronto en vez de esperar a un Redis caído: una petición HTTP o un
  // `subscribe` no pueden quedarse colgados. Con la conexión caída, ioredis rechaza el comando
  // tras un reintento (`maxRetriesPerRequest`) y, si no responde, a los 2 s (`commandTimeout`).
  commands: {
    connectionName: 'api-commands',
    maxRetriesPerRequest: 1,
    commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
  },
  // El suscriptor nunca debe rendirse: el `SUBSCRIBE` queda en cola hasta que Redis esté
  // disponible y, tras una caída, ioredis se vuelve a suscribir solo (`autoResubscribe`).
  subscriber: {
    connectionName: 'api-subscriber',
    maxRetriesPerRequest: null,
  },
};

/**
 * Limitador de avisos por URL: las dos conexiones (comandos y suscripción) fallan a la vez cuando
 * Redis cae, y con un limitador cada una el log tendría el doble de avisos.
 */
const errorWarners = new Map<string, (error: Error) => void>();

function warnerFor(url: string, logger: Logger): (error: Error) => void {
  let warn = errorWarners.get(url);
  if (!warn) {
    warn = throttle((error: Error) => {
      logger.warn(`No se puede usar Redis (${redactUrl(url)}): ${describeError(error)}`);
    }, REDIS_ERROR_LOG_INTERVAL_MS);
    errorWarners.set(url, warn);
  }
  return warn;
}

/**
 * Crea una conexión de ioredis a `url` (`redis://[usuario:clave@]host[:puerto][/indice]`).
 *
 * - NO lanza ni bloquea si Redis está caído: ioredis reconecta solo (espera creciente, 2 s como
 *   máximo entre intentos).
 * - Siempre tiene un listener de `error` (sin él, ioredis lanzaría la excepción y tumbaría el
 *   proceso) que escribe, como mucho una vez cada 30 s, un aviso sin credenciales.
 *
 * @param overrides Opciones extra de ioredis (en los tests, `lazyConnect`).
 */
export function createRedisClient(
  url: string,
  role: RedisRole,
  overrides: RedisOptions = {},
): Redis {
  const logger = new Logger('Redis');
  const client = new Redis(url, { ...ROLE_OPTIONS[role], ...overrides });

  client.on('error', warnerFor(url, logger));
  client.on('ready', () => {
    logger.log(`Conectado a Redis (${redactUrl(url)}, conexión de ${ROLE_LABELS[role]})`);
  });
  return client;
}
