import { NEWS_REQUEST_CHANNEL, type NewsRequest } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChannelNamer } from '../redis/redis-channel';
import type { WorkerRequestRedis } from '../redis/worker-request-publisher';
import { NewsRedisService } from './news-redis.service';

const DB_0 = createChannelNamer({});
const DB_2 = createChannelNamer({ options: { db: 2 } });
const REQUEST: NewsRequest = { symbol: 'SPY', at: '2026-12-08T12:00:00.000Z' };

const createRedis = (overrides: Partial<WorkerRequestRedis> = {}): WorkerRequestRedis => ({
  status: 'ready',
  publish: vi.fn().mockResolvedValue(1),
  ...overrides,
});

describe('NewsRedisService', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('publica la solicitud en JSON en el canal news-request', async () => {
    const redis = createRedis();

    await expect(new NewsRedisService(redis, DB_0).publishRequest(REQUEST)).resolves.toBe(true);

    expect(redis.publish).toHaveBeenCalledTimes(1);
    expect(redis.publish).toHaveBeenCalledWith(NEWS_REQUEST_CHANNEL, JSON.stringify(REQUEST));
    expect(NEWS_REQUEST_CHANNEL).toBe('news-request');
  });

  it('en otro índice de base de datos publica en el canal con su sufijo, no en el de siempre', async () => {
    const redis = createRedis();

    await new NewsRedisService(redis, DB_2).publishRequest(REQUEST);

    expect(redis.publish).toHaveBeenCalledTimes(1);
    expect(redis.publish).toHaveBeenCalledWith('news-request:db2', JSON.stringify(REQUEST));
  });

  it('con Redis caído no lo intenta, devuelve false y avisa en el log', async () => {
    const redis = createRedis({ status: 'reconnecting' });

    await expect(new NewsRedisService(redis, DB_0).publishRequest(REQUEST)).resolves.toBe(false);

    expect(redis.publish).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('solicitud de noticias'));
  });

  it('si publicar falla, no lanza: devuelve false y avisa con el motivo', async () => {
    const redis = createRedis({
      publish: vi.fn().mockRejectedValue(new Error('Command timed out')),
    });

    await expect(new NewsRedisService(redis, DB_0).publishRequest(REQUEST)).resolves.toBe(false);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Command timed out'));
  });

  it('limita los avisos: mil fallos seguidos escriben uno solo', async () => {
    const service = new NewsRedisService(createRedis({ status: 'end' }), DB_0);
    for (let i = 0; i < 1000; i++) await service.publishRequest(REQUEST);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
