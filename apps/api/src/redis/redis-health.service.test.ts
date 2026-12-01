import { afterEach, describe, expect, it, vi } from 'vitest';

import { RedisHealthService } from './redis-health.service';
import type { RedisCommands } from './redis.types';

function createRedis(overrides: Partial<RedisCommands> = {}): RedisCommands {
  return {
    status: 'ready',
    ping: vi.fn().mockResolvedValue('PONG'),
    mget: vi.fn(),
    ...overrides,
  };
}

describe('RedisHealthService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('devuelve true si Redis responde PONG', async () => {
    const redis = createRedis();

    await expect(new RedisHealthService(redis).isHealthy()).resolves.toBe(true);
    expect(redis.ping).toHaveBeenCalledTimes(1);
  });

  it('devuelve false, sin lanzar, si el PING falla', async () => {
    const redis = createRedis({
      ping: vi.fn().mockRejectedValue(new Error('Connection is closed.')),
    });

    await expect(new RedisHealthService(redis).isHealthy()).resolves.toBe(false);
  });

  it('devuelve false si la respuesta no es PONG', async () => {
    const redis = createRedis({ ping: vi.fn().mockResolvedValue('LOADING') });

    await expect(new RedisHealthService(redis).isHealthy()).resolves.toBe(false);
  });

  it.each(['connecting', 'reconnecting', 'close', 'end', 'wait'])(
    'devuelve false AL INSTANTE, sin hacer PING, con la conexión en estado %s',
    async (status) => {
      const redis = createRedis({ status });

      await expect(new RedisHealthService(redis).isHealthy()).resolves.toBe(false);
      expect(redis.ping).not.toHaveBeenCalled();
    },
  );

  it('devuelve false si no responde dentro del tiempo límite', async () => {
    vi.useFakeTimers();
    const redis = createRedis({ ping: vi.fn(() => new Promise<string>(() => undefined)) });

    const result = new RedisHealthService(redis).isHealthy(2000);
    await vi.advanceTimersByTimeAsync(2000);

    await expect(result).resolves.toBe(false);
  });

  it('no deja una promesa rechazada sin gestionar si el PING falla después del límite', async () => {
    vi.useFakeTimers();
    let rejectPing: (error: Error) => void = () => undefined;
    const redis = createRedis({
      ping: vi.fn(() => new Promise<string>((_resolve, reject) => (rejectPing = reject))),
    });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    const result = new RedisHealthService(redis).isHealthy(2000);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(result).resolves.toBe(false);
    rejectPing(new Error('tarde'));
    await vi.advanceTimersByTimeAsync(10);
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
  });
});
