import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MarketDataKind } from '@invertir/shared';

import type { MarketDataKindService } from '../market-data/market-data-kind.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { RedisHealthService } from '../redis/redis-health.service';
import { HealthService } from './health.service';

function createService(
  database: boolean,
  redis = true,
  read: () => Promise<MarketDataKind | null> = () => Promise.resolve('real'),
): HealthService {
  const prisma = { isHealthy: vi.fn().mockResolvedValue(database) };
  const redisHealth = { isHealthy: vi.fn().mockResolvedValue(redis) };
  return new HealthService(
    prisma as unknown as PrismaService,
    redisHealth as unknown as RedisHealthService,
    { read: vi.fn(read) } as unknown as MarketDataKindService,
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
      { read: slow(true) } as unknown as MarketDataKindService,
    );

    const check = service.check();
    await vi.advanceTimersByTimeAsync(2000);

    await expect(check).resolves.toMatchObject({ status: 'ok' });
  });

  describe('marketDataKind', () => {
    it.each(['mock', 'real'] as const)('con %s en app_settings, lo devuelve', async (kind) => {
      const result = await createService(true, true, () => Promise.resolve(kind)).check();

      expect(result.marketDataKind).toBe(kind);
    });

    it('sin valor registrado devuelve null (no omite la clave)', async () => {
      const result = await createService(true, true, () => Promise.resolve(null)).check();

      expect(result).toHaveProperty('marketDataKind', null);
    });

    it('con la base de datos caída devuelve null, aunque se recuerde un valor', async () => {
      const result = await createService(false, true, () => Promise.resolve('mock')).check();

      expect(result.marketDataKind).toBeNull();
      expect(result.status).toBe('degraded');
    });

    it('si leerlo falla, devuelve null y el estado no cambia (nunca lanza)', async () => {
      const result = await createService(true, true, () =>
        Promise.reject(new Error('connection refused')),
      ).check();

      expect(result.marketDataKind).toBeNull();
      expect(result.status).toBe('ok');
    });

    it('si leerlo no responde a tiempo, devuelve null sin bloquear la comprobación', async () => {
      vi.useFakeTimers();
      const service = createService(true, true, () => new Promise(() => undefined));

      const check = service.check();
      await vi.advanceTimersByTimeAsync(2000);

      await expect(check).resolves.toMatchObject({ status: 'ok', marketDataKind: null });
    });

    it('un Redis caído no afecta al valor leído de la base de datos', async () => {
      const result = await createService(true, false, () => Promise.resolve('mock')).check();

      expect(result.marketDataKind).toBe('mock');
      expect(result.status).toBe('degraded');
    });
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
