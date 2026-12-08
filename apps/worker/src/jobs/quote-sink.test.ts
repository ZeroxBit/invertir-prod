import { QUOTES_CHANNEL, channelForDb, type Quote } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { FakeQuoteStore, FakeRedis } from '../../test/helpers/fakes';
import { RedisQuoteSink } from './quote-sink';

const quote = (symbol: string, price = 100): Quote => ({
  symbol,
  price,
  change: 1,
  changePercent: 1,
  volume: 10,
  previousClose: price - 1,
  dayHigh: price + 1,
  dayLow: price - 2,
  updatedAt: '2026-11-30T16:00:00.000Z',
});

const NOW = new Date('2026-11-30T16:00:05Z');

describe('RedisQuoteSink', () => {
  it('hace SET con vida de 2 días y PUBLISH con el JSON de cada cotización, y guarda en BD', async () => {
    const redis = new FakeRedis();
    const store = new FakeQuoteStore();
    const sink = new RedisQuoteSink(redis, store, () => NOW, QUOTES_CHANNEL);
    const aapl = quote('AAPL', 356.1);
    const eur = quote('EUR/USD', 1.16);

    const written = await sink.write(
      [aapl, eur],
      new Map([
        ['AAPL', 1],
        ['EUR/USD', 2],
      ]),
    );

    expect(written).toBe(2);
    expect(redis.commands).toEqual([
      ['SET', 'quote:AAPL', JSON.stringify(aapl), 'EX', '172800'],
      ['PUBLISH', 'quotes', JSON.stringify(aapl)],
      ['SET', 'quote:EUR/USD', JSON.stringify(eur), 'EX', '172800'],
      ['PUBLISH', 'quotes', JSON.stringify(eur)],
    ]);
    expect(store.quotes.get(1)?.quote).toEqual(aapl);
    expect(store.quotes.get(2)?.writtenAt).toEqual(NOW);
  });

  it('publica en el canal de su índice de Redis: el de los tests no es el de desarrollo', async () => {
    const redis = new FakeRedis();
    const sink = new RedisQuoteSink(
      redis,
      new FakeQuoteStore(),
      () => NOW,
      channelForDb(QUOTES_CHANNEL, 1),
    );
    const aapl = quote('AAPL');

    await sink.write([aapl], new Map([['AAPL', 1]]));

    expect(redis.commands.filter(([command]) => command === 'PUBLISH')).toEqual([
      ['PUBLISH', 'quotes:db1', JSON.stringify(aapl)],
    ]);
  });

  it('con una lista vacía no toca Redis ni la BD', async () => {
    const redis = new FakeRedis();
    const store = new FakeQuoteStore();

    expect(
      await new RedisQuoteSink(redis, store, () => NOW, QUOTES_CHANNEL).write([], new Map()),
    ).toBe(0);
    expect(redis.commands).toEqual([]);
    expect(store.quotes.size).toBe(0);
  });

  it('si Redis rechaza un comando lanza y no escribe en la BD', async () => {
    const redis = new FakeRedis();
    redis.failWith = new Error("READONLY You can't write against a read only replica");
    const store = new FakeQuoteStore();
    const sink = new RedisQuoteSink(redis, store, () => NOW, QUOTES_CHANNEL);

    await expect(sink.write([quote('AAPL')], new Map([['AAPL', 1]]))).rejects.toThrow(/Redis/);
    expect(store.quotes.size).toBe(0);
  });
});
