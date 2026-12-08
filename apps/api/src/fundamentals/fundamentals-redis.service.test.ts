import { FUNDAMENTALS_REQUEST_CHANNEL, type FundamentalsRequest } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChannelNamer } from '../redis/redis-channel';
import { FundamentalsRedisService, type FundamentalsRedis } from './fundamentals-redis.service';

/** Nombre de canales en el índice 0 (el de desarrollo): los nombres de siempre. */
const DB_0 = createChannelNamer({});
/** Nombre de canales en el índice 2 (el de los tests de integración de la API). */
const DB_2 = createChannelNamer({ options: { db: 2 } });

const REQUEST: FundamentalsRequest = {
  symbol: 'KO',
  reason: 'missing',
  at: '2026-12-07T12:00:00.000Z',
};

const createRedis = (overrides: Partial<FundamentalsRedis> = {}): FundamentalsRedis => ({
  status: 'ready',
  publish: vi.fn().mockResolvedValue(1),
  ...overrides,
});

describe('FundamentalsRedisService', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('publica la solicitud en JSON en el canal fundamentals-request', async () => {
    const redis = createRedis();

    await expect(new FundamentalsRedisService(redis, DB_0).publishRequest(REQUEST)).resolves.toBe(
      true,
    );

    expect(redis.publish).toHaveBeenCalledWith(
      FUNDAMENTALS_REQUEST_CHANNEL,
      JSON.stringify(REQUEST),
    );
    expect(FUNDAMENTALS_REQUEST_CHANNEL).toBe('fundamentals-request');
  });

  it('en otro índice de base de datos publica en el canal con su sufijo, no en el de siempre', async () => {
    const redis = createRedis();

    await new FundamentalsRedisService(redis, DB_2).publishRequest(REQUEST);

    expect(redis.publish).toHaveBeenCalledTimes(1);
    expect(redis.publish).toHaveBeenCalledWith('fundamentals-request:db2', JSON.stringify(REQUEST));
  });

  it('con Redis caído no lo intenta, devuelve false y avisa en el log', async () => {
    const redis = createRedis({ status: 'reconnecting' });

    await expect(new FundamentalsRedisService(redis, DB_0).publishRequest(REQUEST)).resolves.toBe(
      false,
    );

    expect(redis.publish).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No se pudo avisar al worker'));
  });

  it('si publicar falla, no lanza: devuelve false y avisa', async () => {
    const redis = createRedis({
      publish: vi.fn().mockRejectedValue(new Error('Command timed out')),
    });

    await expect(new FundamentalsRedisService(redis, DB_0).publishRequest(REQUEST)).resolves.toBe(
      false,
    );

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Command timed out'));
  });

  it('limita los avisos: mil fallos seguidos escriben uno solo', async () => {
    const service = new FundamentalsRedisService(createRedis({ status: 'end' }), DB_0);

    for (let i = 0; i < 1000; i++) await service.publishRequest(REQUEST);

    expect(warn).toHaveBeenCalledTimes(1);
  });
});
