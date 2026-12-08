import { WORKER_QUOTE_INTERVAL_KEY } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { QuoteIntervalService, type QuoteIntervalRedis } from './quote-interval.service';

const redisWith = (overrides: Partial<QuoteIntervalRedis> = {}): QuoteIntervalRedis => ({
  status: 'ready',
  get: vi.fn().mockResolvedValue(null),
  ...overrides,
});

describe('QuoteIntervalService', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lee la clave que publica el worker', async () => {
    const redis = redisWith({ get: vi.fn().mockResolvedValue('60') });
    await expect(new QuoteIntervalService(redis).read()).resolves.toBe(60);
    expect(redis.get).toHaveBeenCalledWith(WORKER_QUOTE_INTERVAL_KEY);
  });

  it.each([
    ['37.5', 37.5],
    [' 900 ', 900],
  ])('interpreta "%s" como %f segundos', async (value, expected) => {
    const service = new QuoteIntervalService(redisWith({ get: vi.fn().mockResolvedValue(value) }));
    await expect(service.read()).resolves.toBe(expected);
  });

  it.each([null, '', '0', '-5', 'abc', '1e3', 'Infinity', 'NaN'])(
    'un valor %j es null',
    async (value) => {
      const service = new QuoteIntervalService(
        redisWith({ get: vi.fn().mockResolvedValue(value) }),
      );
      await expect(service.read()).resolves.toBeNull();
    },
  );

  it('con Redis sin conexión devuelve null sin intentar leer', async () => {
    const redis = redisWith({ status: 'reconnecting' });
    await expect(new QuoteIntervalService(redis).read()).resolves.toBeNull();
    expect(redis.get).not.toHaveBeenCalled();
  });

  it('si la lectura falla devuelve null (nunca lanza) y lo registra', async () => {
    const redis = redisWith({ get: vi.fn().mockRejectedValue(new Error('timeout')) });
    await expect(new QuoteIntervalService(redis).read()).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('timeout'));
  });
});
