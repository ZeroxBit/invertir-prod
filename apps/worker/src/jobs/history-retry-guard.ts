import { describeError } from './errors';
import type { JobLogger } from './types';

/** Fallos seguidos con los que se deja de intentar cargar el histórico de un símbolo. */
export const HISTORY_RETRY_MAX_FAILURES = 3;

/** Espera, desde el último fallo, antes de volver a intentarlo (24 horas). */
export const HISTORY_RETRY_WINDOW_SECONDS = 24 * 60 * 60;

/** Prefijo de las claves de Redis: una por símbolo, con el número de fallos. */
export const HISTORY_RETRY_KEY_PREFIX = 'backfill:history-failures:';

/**
 * Freno de los reintentos de la carga ÚNICA del histórico de los instrumentos con operaciones
 * pasadas (`TrackingState.historyOnly`). Sin él, un símbolo que el proveedor no sirve (o sin datos)
 * seguiría sin velas y cada `backfill` (al arrancar, tras `catalog-sync` a las 06:00 o al aparecer
 * otro símbolo) volvería a gastarle un crédito.
 *
 * Criterio: tras {@link HISTORY_RETRY_MAX_FAILURES} fallos seguidos (los tres intentos del propio
 * job), o tras uno solo si es definitivo (el símbolo no existe o el plan no lo incluye, o el
 * proveedor no tiene velas), no se vuelve a intentar hasta pasadas 24 h desde el último fallo. Un
 * éxito no necesita marca: el símbolo ya tiene velas y `backfill` no lo vuelve a pedir.
 */
export interface HistoryRetryGuard {
  /** `true` si el símbolo agotó sus intentos y todavía no pasó la espera. */
  isBlocked(symbol: string): Promise<boolean>;
  /** Anota un fallo; `permanent` agota los intentos de golpe. */
  recordFailure(symbol: string, permanent: boolean): Promise<void>;
}

/** Parte de ioredis que usa {@link RedisHistoryRetryGuard}. */
export interface HistoryRetryRedis {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
}

/**
 * {@link HistoryRetryGuard} en Redis: la marca sobrevive a los reinicios del worker (que si no
 * reiniciarían el contador) y caduca sola. Nunca lanza: si Redis falla se registra y se actúa como si
 * no hubiera marca (con Redis caído, la cola tampoco funciona).
 */
export class RedisHistoryRetryGuard implements HistoryRetryGuard {
  constructor(
    private readonly redis: HistoryRetryRedis,
    private readonly logger: JobLogger,
  ) {}

  async isBlocked(symbol: string): Promise<boolean> {
    try {
      const failures = Number(await this.redis.get(keyOf(symbol)));
      return failures >= HISTORY_RETRY_MAX_FAILURES;
    } catch (error) {
      this.logger.warn(
        `backfill: no se pudo consultar los fallos previos de ${symbol}: ${describeError(error)}`,
      );
      return false;
    }
  }

  async recordFailure(symbol: string, permanent: boolean): Promise<void> {
    const key = keyOf(symbol);
    try {
      if (permanent) {
        await this.redis.set(
          key,
          String(HISTORY_RETRY_MAX_FAILURES),
          'EX',
          HISTORY_RETRY_WINDOW_SECONDS,
        );
        return;
      }
      await this.redis.incr(key);
      // Cada fallo renueva la espera: se cuenta desde el último.
      await this.redis.expire(key, HISTORY_RETRY_WINDOW_SECONDS);
    } catch (error) {
      this.logger.warn(
        `backfill: no se pudo anotar el fallo de ${symbol}: ${describeError(error)}`,
      );
    }
  }
}

function keyOf(symbol: string): string {
  return `${HISTORY_RETRY_KEY_PREFIX}${symbol}`;
}
