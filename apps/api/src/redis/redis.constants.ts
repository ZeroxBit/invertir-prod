/** Conexión de Redis para los comandos normales (`GET`, `PING`...). */
export const REDIS_COMMANDS = Symbol('REDIS_COMMANDS');

/**
 * Conexión de Redis DEDICADA a `SUBSCRIBE`: en modo suscriptor una conexión no admite otros
 * comandos, por eso no se puede compartir con la de comandos.
 */
export const REDIS_SUBSCRIBER = Symbol('REDIS_SUBSCRIBER');

/** Tiempo máximo que se espera a una respuesta de Redis en la conexión de comandos. */
export const REDIS_COMMAND_TIMEOUT_MS = 2000;

/** Cada cuánto como mucho se registra un error de conexión (ioredis emite uno por reintento). */
export const REDIS_ERROR_LOG_INTERVAL_MS = 30_000;
