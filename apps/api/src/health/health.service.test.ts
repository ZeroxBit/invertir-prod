import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import type { RedisHealthService } from '../redis/redis-health.service';
import { HealthService } from './health.service';

function createService(database: boolean, redis = true): HealthService {
  const prisma = { isHealthy: vi.fn().mockResolvedValue(database) };
  const redisHealth = { isHealthy: vi.fn().mockResolvedValue(redis) };
  return new HealthService(
    prisma as unknown as PrismaService,
    redisHealth as unknown as RedisHealthService,
  );
}

describe('HealthService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('devuelve ok con la base de datos y Redis arriba', async () => {
    const result = await createService(true, true).check();

    expect(result.status).toBe('ok');
    expect(result.services).toEqual({ database: 'up', redis: 'up' });
  });

  it('devuelve degraded con la base de datos abajo', async () => {
    const result = await createService(false, true).check();

    expect(result.status).toBe('degraded');
    expect(result.services).toEqual({ database: 'down', redis: 'up' });
  });

  it('devuelve degraded con Redis abajo', async () => {
    const result = await createService(true, false).check();

    expect(result.status).toBe('degraded');
    expect(result.services).toEqual({ database: 'up', redis: 'down' });
  });

  it('devuelve degraded con los dos servicios abajo', async () => {
    const result = await createService(false, false).check();

    expect(result.status).toBe('degraded');
    expect(result.services).toEqual({ database: 'down', redis: 'down' });
  });

  it('comprueba los dos servicios a la vez, no uno detrás de otro', async () => {
    vi.useFakeTimers();
    const slow = (value: boolean) =>
      vi.fn(() => new Promise<boolean>((resolve) => setTimeout(() => resolve(value), 2000)));
    const service = new HealthService(
      { isHealthy: slow(true) } as unknown as PrismaService,
      { isHealthy: slow(true) } as unknown as RedisHealthService,
    );

    const check = service.check();
    await vi.advanceTimersByTimeAsync(2000);

    await expect(check).resolves.toMatchObject({ status: 'ok' });
  });

  it('incluye la fecha en ISO 8601 y el uptime en segundos enteros', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-15T10:30:00.000Z'));

    const result = await createService(true).check();

    expect(result.timestamp).toBe('2026-01-15T10:30:00.000Z');
    expect(Number.isInteger(result.uptimeSeconds)).toBe(true);
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });
});
