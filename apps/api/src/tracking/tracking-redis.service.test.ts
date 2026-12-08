import { TRACKING_CHANNEL, type TrackingEvent } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChannelNamer } from '../redis/redis-channel';
import { TrackingRedisService, type TrackingRedis } from './tracking-redis.service';

const NOW = new Date('2026-04-01T12:00:00.000Z');
/** Nombre de canales en el índice 0 (el de desarrollo): los nombres de siempre. */
const DB_0 = createChannelNamer({});
/** Nombre de canales en el índice 2 (el de los tests de integración de la API). */
const DB_2 = createChannelNamer({ options: { db: 2 } });

function createRedis(overrides: Partial<TrackingRedis> = {}): TrackingRedis {
  return { status: 'ready', publish: vi.fn().mockResolvedValue(1), ...overrides };
}

describe('TrackingRedisService', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('publica el motivo y la hora del reloj en el canal tracking', async () => {
    const redis = createRedis();

    await expect(
      new TrackingRedisService(redis, () => NOW, DB_0).publish('portfolio'),
    ).resolves.toBe(true);

    expect(TRACKING_CHANNEL).toBe('tracking');
    expect(redis.publish).toHaveBeenCalledTimes(1);
    const [channel, message] = vi.mocked(redis.publish).mock.calls[0] ?? [];
    expect(channel).toBe(TRACKING_CHANNEL);
    expect(JSON.parse(message ?? '') as TrackingEvent).toEqual({
      reason: 'portfolio',
      at: '2026-04-01T12:00:00.000Z',
    });
  });

  it('en otro índice de base de datos publica en el canal con su sufijo, no en el de siempre', async () => {
    const redis = createRedis();

    await new TrackingRedisService(redis, () => NOW, DB_2).publish('alerts');

    expect(redis.publish).toHaveBeenCalledTimes(1);
    expect(vi.mocked(redis.publish).mock.calls[0]?.[0]).toBe('tracking:db2');
  });

  it.each(['portfolio', 'alerts'] as const)('admite el motivo %s', async (reason) => {
    const redis = createRedis();
    await new TrackingRedisService(redis, () => NOW, DB_0).publish(reason);
    const message = vi.mocked(redis.publish).mock.calls[0]?.[1] ?? '';
    expect((JSON.parse(message) as TrackingEvent).reason).toBe(reason);
  });

  it('con Redis sin conexión no lo intenta, devuelve false y avisa en el registro', async () => {
    for (const status of ['connecting', 'reconnecting', 'end', 'wait']) {
      warn.mockClear();
      const redis = createRedis({ status });
      const service = new TrackingRedisService(redis, () => NOW, DB_0);

      await expect(service.publish('alerts')).resolves.toBe(false);

      expect(redis.publish).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    }
  });

  it('si PUBLISH falla no lanza: devuelve false y lo registra', async () => {
    const redis = createRedis({ publish: vi.fn().mockRejectedValue(new Error('READONLY')) });
    const service = new TrackingRedisService(redis, () => NOW, DB_0);

    await expect(service.publish('portfolio')).resolves.toBe(false);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('READONLY'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('próximo repaso'));
  });

  it('limita los avisos del registro: mil fallos seguidos escriben uno solo', async () => {
    const redis = createRedis({ publish: vi.fn().mockRejectedValue(new Error('caído')) });
    const service = new TrackingRedisService(redis, () => NOW, DB_0);

    for (let i = 0; i < 1000; i++) await service.publish('alerts');

    expect(warn).toHaveBeenCalledTimes(1);
  });
});
