import { quoteCacheKey, type Quote } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import type { RedisCommands } from '../redis/redis.types';
import { QuoteReaderService } from './quote-reader.service';

const quote = (symbol: string, price: number): Quote => ({
  symbol,
  price,
  change: 1,
  changePercent: 0.5,
  volume: 10,
  previousClose: price - 1,
  dayHigh: price + 1,
  dayLow: price - 2,
  updatedAt: '2026-04-01T15:00:00.000Z',
});

const dbRow = (symbol: string, price: number) => ({
  price,
  change: 2,
  changePercent: 1,
  volume: 20,
  previousClose: price - 2,
  dayHigh: price + 2,
  dayLow: price - 3,
  quotedAt: new Date('2026-03-09T20:00:00.000Z'),
  instrument: { symbol },
});

function setup(
  options: {
    redis?: Partial<RedisCommands>;
    rows?: ReturnType<typeof dbRow>[];
    dbError?: Error;
  } = {},
) {
  const mget = vi.fn<RedisCommands['mget']>().mockResolvedValue([]);
  const redis: RedisCommands = {
    status: 'ready',
    ping: vi.fn(),
    mget,
    ...options.redis,
  };
  const findMany = vi
    .fn()
    .mockImplementation(() =>
      options.dbError === undefined
        ? Promise.resolve(options.rows ?? [])
        : Promise.reject(options.dbError),
    );
  const prisma = { quoteLatest: { findMany } } as unknown as PrismaService;
  return { service: new QuoteReaderService(redis, prisma), redis, mget, findMany };
}

describe('QuoteReaderService', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sin símbolos no consulta nada', async () => {
    const { service, mget, findMany } = setup();
    expect((await service.readMany([])).size).toBe(0);
    expect(mget).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('lee de Redis con UNA sola llamada (mget) y no toca la base si están todas', async () => {
    const { service, mget, findMany } = setup();
    mget.mockResolvedValue([
      JSON.stringify(quote('AAPL', 190)),
      JSON.stringify(quote('MSFT', 430)),
    ]);

    const result = await service.readMany(['AAPL', 'MSFT']);

    expect(mget).toHaveBeenCalledTimes(1);
    expect(mget).toHaveBeenCalledWith(quoteCacheKey('AAPL'), quoteCacheKey('MSFT'));
    expect(result.get('AAPL')?.price).toBe(190);
    expect(result.get('MSFT')?.price).toBe(430);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('los símbolos repetidos se leen una vez', async () => {
    const { service, mget } = setup();
    mget.mockResolvedValue([JSON.stringify(quote('AAPL', 190))]);
    await service.readMany(['AAPL', 'AAPL', 'AAPL']);
    expect(mget).toHaveBeenCalledWith(quoteCacheKey('AAPL'));
  });

  it('los que no están en Redis salen de quotes_latest, en una sola consulta', async () => {
    const { service, mget, findMany } = setup({ rows: [dbRow('MSFT', 430)] });
    mget.mockResolvedValue([JSON.stringify(quote('AAPL', 190)), null, null]);

    const result = await service.readMany(['AAPL', 'MSFT', 'NODATA']);

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instrument: { symbol: { in: ['MSFT', 'NODATA'] } } },
    });
    expect(result.get('AAPL')?.price).toBe(190);
    expect(result.get('MSFT')).toEqual({
      symbol: 'MSFT',
      price: 430,
      change: 2,
      changePercent: 1,
      volume: 20,
      previousClose: 428,
      dayHigh: 432,
      dayLow: 427,
      updatedAt: '2026-03-09T20:00:00.000Z',
    });
    // Sin cotización en ningún sitio: no aparece (no se inventa).
    expect(result.has('NODATA')).toBe(false);
  });

  it.each([
    ['un JSON roto', '{no es json'],
    ['un objeto sin la forma de una cotización', '{"symbol":"AAPL"}'],
    ['la cotización de OTRO símbolo', JSON.stringify(quote('MSFT', 430))],
  ])('%s en Redis se ignora y se usa la base de datos', async (_name, value) => {
    const { service, mget } = setup({ rows: [dbRow('AAPL', 191)] });
    mget.mockResolvedValue([value]);
    const result = await service.readMany(['AAPL']);
    expect(result.get('AAPL')?.price).toBe(191);
  });

  it('con Redis sin conexión no lo intenta y usa la base de datos', async () => {
    const { service, mget } = setup({
      redis: { status: 'reconnecting' },
      rows: [dbRow('AAPL', 191)],
    });
    const result = await service.readMany(['AAPL']);
    expect(mget).not.toHaveBeenCalled();
    expect(result.get('AAPL')?.price).toBe(191);
  });

  it('si Redis falla, la lectura sigue con la base de datos (nunca falla por Redis)', async () => {
    const { service, mget } = setup({ rows: [dbRow('AAPL', 191)] });
    mget.mockRejectedValue(new Error('timeout'));
    const result = await service.readMany(['AAPL']);
    expect(result.get('AAPL')?.price).toBe(191);
  });

  it('si la base de datos falla, el error llega a quien llama', async () => {
    const { service } = setup({ dbError: new Error('base caída') });
    await expect(service.readMany(['AAPL'])).rejects.toThrow('base caída');
  });
});
