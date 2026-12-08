import { describe, expect, it } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  HISTORY_RETRY_KEY_PREFIX,
  HISTORY_RETRY_MAX_FAILURES,
  HISTORY_RETRY_WINDOW_SECONDS,
  RedisHistoryRetryGuard,
  type HistoryRetryRedis,
} from './history-retry-guard';

/** Redis mínimo: valores en texto y la caducidad (en segundos) de cada clave. */
class MemoryRedis implements HistoryRetryRedis {
  readonly values = new Map<string, string>();
  readonly ttl = new Map<string, number>();
  failWith: Error | undefined;

  private check(): void {
    if (this.failWith) throw this.failWith;
  }

  async get(key: string): Promise<string | null> {
    this.check();
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string, _mode: 'EX', seconds: number): Promise<unknown> {
    this.check();
    this.values.set(key, value);
    this.ttl.set(key, seconds);
    return 'OK';
  }

  async incr(key: string): Promise<number> {
    this.check();
    const next = Number(this.values.get(key) ?? 0) + 1;
    this.values.set(key, String(next));
    return next;
  }

  async expire(key: string, seconds: number): Promise<unknown> {
    this.check();
    this.ttl.set(key, seconds);
    return 1;
  }

  async del(key: string): Promise<unknown> {
    this.check();
    this.ttl.delete(key);
    return this.values.delete(key) ? 1 : 0;
  }
}

function setup() {
  const redis = new MemoryRedis();
  const logger = recordingLogger();
  return { redis, logger, guard: new RedisHistoryRetryGuard(redis, logger) };
}

describe('RedisHistoryRetryGuard', () => {
  it('un símbolo sin fallos no está bloqueado', async () => {
    const { guard } = setup();

    expect(await guard.isBlocked('KO')).toBe(false);
  });

  it('se bloquea al llegar al tercer fallo seguido, no antes', async () => {
    const { guard } = setup();

    await guard.recordFailure('KO', false);
    await guard.recordFailure('KO', false);
    expect(await guard.isBlocked('KO')).toBe(false);
    await guard.recordFailure('KO', false);

    expect(HISTORY_RETRY_MAX_FAILURES).toBe(3);
    expect(await guard.isBlocked('KO')).toBe(true);
  });

  it('un fallo definitivo lo bloquea de golpe', async () => {
    const { guard } = setup();

    await guard.recordFailure('KO', true);

    expect(await guard.isBlocked('KO')).toBe(true);
  });

  it('cada símbolo lleva su propia cuenta', async () => {
    const { guard } = setup();

    await guard.recordFailure('KO', true);

    expect(await guard.isBlocked('DIS')).toBe(false);
  });

  it('la marca caduca a las 24 h del último fallo (cada fallo renueva la espera)', async () => {
    const { guard, redis } = setup();

    await guard.recordFailure('KO', false);
    redis.ttl.set(`${HISTORY_RETRY_KEY_PREFIX}KO`, 10); // ya casi caducada
    await guard.recordFailure('KO', false);
    expect(redis.ttl.get(`${HISTORY_RETRY_KEY_PREFIX}KO`)).toBe(HISTORY_RETRY_WINDOW_SECONDS);
    await guard.recordFailure('MSFT', true);

    expect(HISTORY_RETRY_WINDOW_SECONDS).toBe(86_400);
    expect(redis.ttl.get(`${HISTORY_RETRY_KEY_PREFIX}MSFT`)).toBe(HISTORY_RETRY_WINDOW_SECONDS);
  });

  it('un éxito borra los fallos y la espera: los fallos tienen que ser seguidos', async () => {
    const { guard, redis } = setup();
    await guard.recordFailure('KO', false);
    await guard.recordFailure('KO', false);

    await guard.recordSuccess('KO');
    await guard.recordFailure('KO', false);

    expect(await guard.isBlocked('KO')).toBe(false);
    expect(redis.values.get(`${HISTORY_RETRY_KEY_PREFIX}KO`)).toBe('1');
  });

  it('un éxito desbloquea a un símbolo frenado (la consulta programada lo intenta y funciona)', async () => {
    const { guard } = setup();
    await guard.recordFailure('KO', true);
    expect(await guard.isBlocked('KO')).toBe(true);

    await guard.recordSuccess('KO');

    expect(await guard.isBlocked('KO')).toBe(false);
  });

  it('si Redis falla no lanza: no bloquea y lo deja en el log', async () => {
    const { guard, redis, logger } = setup();
    redis.failWith = new Error('Redis caído');

    expect(await guard.isBlocked('KO')).toBe(false);
    await expect(guard.recordFailure('KO', false)).resolves.toBeUndefined();
    await expect(guard.recordSuccess('KO')).resolves.toBeUndefined();

    expect(logger.text('warn')).toContain('no se pudo consultar los fallos previos de KO');
    expect(logger.text('warn')).toContain('no se pudo anotar el fallo de KO');
    expect(logger.text('warn')).toContain('no se pudo borrar los fallos previos de KO');
  });
});
