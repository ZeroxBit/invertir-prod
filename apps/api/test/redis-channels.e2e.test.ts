import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  NOTIFICATIONS_CHANNEL,
  QUOTES_CHANNEL,
  channelForDb,
  type NotificationItem,
  type Quote,
} from '@invertir/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import { RealtimeGateway } from '../src/realtime/realtime.gateway';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

/**
 * Los canales pub/sub dependen del índice de base de datos de la conexión de Redis (con Redis
 * simulado): en el índice 0 los nombres de siempre y en otro, con su sufijo. La comprobación con un
 * Redis real está en `test/integration/channel-isolation.integration.test.ts`.
 */

const QUOTE: Quote = {
  symbol: 'AAPL',
  price: 190,
  change: 1,
  changePercent: 0.5,
  volume: 1,
  previousClose: 189,
  dayHigh: 191,
  dayLow: 188,
  updatedAt: '2026-04-01T15:00:00.000Z',
};

const NOTIFICATION: NotificationItem = {
  id: 4,
  alertId: 3,
  data: {
    condition: { kind: 'price', direction: 'above', threshold: '200' },
    symbol: 'AAPL',
    name: 'Apple Inc.',
    currency: 'USD',
    value: 201.5,
    reference: null,
    price: 201.5,
    quotedAt: '2026-04-01T15:00:00.000Z',
  },
  simulated: false,
  createdAt: '2026-04-01T15:00:01.000Z',
  readAt: null,
};

describe('Canales de Redis según el índice de base de datos (Redis simulado)', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.restoreAllMocks();
  });

  async function start(db: number) {
    const redis = createFakeRedis(db);
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() }),
      redis,
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
    const gateway = app.get(RealtimeGateway);
    return {
      redis,
      broadcastQuote: vi.spyOn(gateway, 'broadcastQuote').mockImplementation(() => undefined),
      broadcastNotification: vi
        .spyOn(gateway, 'broadcastNotification')
        .mockImplementation(() => undefined),
    };
  }

  it('índice 0: se suscribe a los canales de siempre', async () => {
    const { redis } = await start(0);

    expect(redis.subscriber.subscribe.mock.calls).toEqual([['quotes'], ['notifications']]);
  });

  it('índice 2: se suscribe a los canales con sufijo y a ningún otro', async () => {
    const { redis } = await start(2);

    expect(redis.subscriber.subscribe.mock.calls).toEqual([
      [channelForDb(QUOTES_CHANNEL, 2)],
      [channelForDb(NOTIFICATIONS_CHANNEL, 2)],
    ]);
    expect(redis.subscriber.subscribe.mock.calls).toEqual([['quotes:db2'], ['notifications:db2']]);
  });

  it('índice 2: solo reenvía lo publicado en los canales con sufijo', async () => {
    const { redis, broadcastQuote, broadcastNotification } = await start(2);

    redis.publish(QUOTES_CHANNEL, JSON.stringify(QUOTE));
    redis.publish(NOTIFICATIONS_CHANNEL, JSON.stringify(NOTIFICATION));
    redis.publish('quotes:db1', JSON.stringify(QUOTE));
    expect(broadcastQuote).not.toHaveBeenCalled();
    expect(broadcastNotification).not.toHaveBeenCalled();

    redis.publish('quotes:db2', JSON.stringify(QUOTE));
    redis.publish('notifications:db2', JSON.stringify(NOTIFICATION));
    expect(broadcastQuote).toHaveBeenCalledWith(QUOTE);
    expect(broadcastNotification).toHaveBeenCalledWith(NOTIFICATION);
  });

  it('índice 0: reenvía lo publicado en los canales de siempre y no en los de otros índices', async () => {
    const { redis, broadcastQuote } = await start(0);

    redis.publish('quotes:db2', JSON.stringify(QUOTE));
    expect(broadcastQuote).not.toHaveBeenCalled();

    redis.publish(QUOTES_CHANNEL, JSON.stringify(QUOTE));
    expect(broadcastQuote).toHaveBeenCalledTimes(1);
  });
});
