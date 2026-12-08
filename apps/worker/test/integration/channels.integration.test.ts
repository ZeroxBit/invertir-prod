import {
  FAVORITES_CHANNEL,
  NOTIFICATIONS_CHANNEL,
  QUOTES_CHANNEL,
  TRACKING_CHANNEL,
  channelForDb,
  type NotificationItem,
  type Quote,
} from '@invertir/shared';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { RedisNotificationPublisher } from '../../src/alerts/notification-publisher';
import { RedisQuoteSink } from '../../src/jobs/quote-sink';
import { RedisChannelSubscription } from '../../src/redis/channel-subscription';
import {
  TrackingWatcher,
  favoritesChannel,
  trackingChannel,
} from '../../src/tracking/tracking-watcher';
import type { TrackingChange, TrackingService } from '../../src/tracking/tracking.service';
import { FakeQuoteStore, recordingLogger } from '../helpers/fakes';
import { TEST_CHANNELS, TEST_REDIS_DB, TEST_REDIS_URL } from './constants';
import { createRedis, resetRedis, waitFor } from './helpers';

/**
 * Aislamiento del pub/sub por índice de Redis. El pub/sub NO distingue índices: sin sufijos, lo que
 * publican estas pruebas (índice 1) lo recibiría la app de desarrollo (índice 0), y al revés. Cada
 * índice distinto de 0 usa canales con su propio sufijo (`channelForDb`); el 0 conserva los nombres
 * de siempre.
 *
 * Los mensajes «de desarrollo» (sin sufijo) llevan símbolos y marcas propios, para no confundirlos con
 * lo que publiquen otras pruebas o la app de desarrollo en el mismo servidor.
 */
const PLAIN = {
  quotes: QUOTES_CHANNEL,
  notifications: NOTIFICATIONS_CHANNEL,
  favorites: FAVORITES_CHANNEL,
  tracking: TRACKING_CHANNEL,
} as const;

let redis: Redis;
const opened: Redis[] = [];
const watchers: TrackingWatcher[] = [];

/** Conexión suscrita a un canal que apunta lo que recibe. */
async function listen<T>(channel: string): Promise<T[]> {
  const subscriber = createRedis();
  opened.push(subscriber);
  const received: T[] = [];
  subscriber.on('message', (name, message) => {
    if (name === channel) received.push(JSON.parse(message) as T);
  });
  await subscriber.subscribe(channel);
  return received;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const quote = (symbol: string): Quote => ({
  symbol,
  price: 10,
  change: 0,
  changePercent: 0,
  volume: 1,
  previousClose: 10,
  dayHigh: 11,
  dayLow: 9,
  updatedAt: '2026-11-30T16:00:00.000Z',
});

beforeAll(async () => {
  redis = createRedis();
  await resetRedis(redis);
});

afterEach(async () => {
  await Promise.all(watchers.splice(0).map((watcher) => watcher.stop()));
  await Promise.all(opened.splice(0).map((client) => client.quit()));
});

afterAll(async () => {
  await resetRedis(redis);
  await redis.quit();
});

describe('nombres de los canales del índice de los tests', () => {
  it('son los de siempre más el sufijo del índice, calculados con channelForDb', () => {
    expect(TEST_REDIS_DB).toBe(1);
    expect(TEST_CHANNELS.quotes).toBe(channelForDb(QUOTES_CHANNEL, TEST_REDIS_DB));
    expect(TEST_CHANNELS.tracking).toBe(channelForDb(TRACKING_CHANNEL, TEST_REDIS_DB));
    expect(TEST_CHANNELS.quotes).not.toBe(PLAIN.quotes);
    expect(TEST_CHANNELS.notifications).not.toBe(PLAIN.notifications);
    expect(TEST_CHANNELS.favorites).not.toBe(PLAIN.favorites);
    expect(TEST_CHANNELS.tracking).not.toBe(PLAIN.tracking);
  });
});

describe('seguimiento: avisos en tracking y favorites', () => {
  /** Watcher con las suscripciones reales del índice 1 y un recálculo que se cuenta. */
  async function start() {
    const recalculate = vi.fn<(reason: string) => Promise<TrackingChange>>(async () => ({
      added: [],
      removed: [],
      dailyOnlyAdded: [],
      dailyOnlyRemoved: [],
      historyOnlyAdded: [],
      historyOnlyRemoved: [],
      intervalsChanged: false,
    }));
    const watcher = new TrackingWatcher({
      channels: [
        favoritesChannel(
          new RedisChannelSubscription(
            TEST_REDIS_URL,
            TEST_CHANNELS.favorites,
            'worker-isolation-favorites',
          ),
        ),
        trackingChannel(
          new RedisChannelSubscription(
            TEST_REDIS_URL,
            TEST_CHANNELS.tracking,
            'worker-isolation-tracking',
          ),
        ),
      ],
      tracking: { recalculate } as unknown as TrackingService,
      logger: recordingLogger(),
      isStopping: () => false,
      coalesceMs: 100,
      refreshMs: 3_600_000,
    });
    await watcher.start();
    watchers.push(watcher);
    return recalculate;
  }

  const trackingEvent = JSON.stringify({ reason: 'portfolio', at: new Date().toISOString() });
  const favoritesEvent = JSON.stringify({
    action: 'added',
    symbol: 'KO',
    at: new Date().toISOString(),
  });

  it('un aviso en tracking SIN sufijo (el de desarrollo) NO despierta al watcher del índice 1; con sufijo, sí', async () => {
    const recalculate = await start();

    await redis.publish(PLAIN.tracking, trackingEvent);
    await pause(700);
    expect(recalculate).not.toHaveBeenCalled();

    await redis.publish(TEST_CHANNELS.tracking, trackingEvent);
    await waitFor('recálculo por el aviso con sufijo', async () =>
      recalculate.mock.calls.length > 0 ? true : undefined,
    );
    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate.mock.calls[0]?.[0]).toBe('operaciones del portafolio');
  });

  it('lo mismo con favorites', async () => {
    const recalculate = await start();

    await redis.publish(PLAIN.favorites, favoritesEvent);
    await pause(700);
    expect(recalculate).not.toHaveBeenCalled();

    await redis.publish(TEST_CHANNELS.favorites, favoritesEvent);
    await waitFor('recálculo por el aviso con sufijo', async () =>
      recalculate.mock.calls.length > 0 ? true : undefined,
    );
    expect(recalculate).toHaveBeenCalledTimes(1);
  });
});

describe('lo que publica el worker', () => {
  it('las cotizaciones del sink llegan al canal con sufijo y NO al quotes de desarrollo', async () => {
    const plain = await listen<Quote>(PLAIN.quotes);
    const suffixed = await listen<Quote>(TEST_CHANNELS.quotes);
    const sink = new RedisQuoteSink(
      redis,
      new FakeQuoteStore(),
      () => new Date('2026-11-30T16:00:05Z'),
      TEST_CHANNELS.quotes,
    );

    await sink.write([quote('AISLAMIENTO')], new Map([['AISLAMIENTO', 1]]));
    await waitFor('cotización en el canal del índice 1', async () =>
      suffixed.some((item) => item.symbol === 'AISLAMIENTO') ? true : undefined,
    );
    await pause(300);

    expect(plain.filter((item) => item.symbol === 'AISLAMIENTO')).toEqual([]);
  });

  it('los avisos de alertas llegan al canal con sufijo y NO al notifications de desarrollo', async () => {
    const plain = await listen<NotificationItem>(PLAIN.notifications);
    const suffixed = await listen<NotificationItem>(TEST_CHANNELS.notifications);
    const item: NotificationItem = {
      id: 987_654,
      alertId: 1,
      data: {
        condition: { kind: 'price', direction: 'above', threshold: '1' },
        symbol: 'AISLAMIENTO',
        name: 'Aislamiento',
        currency: 'USD',
        value: 2,
        reference: 1,
        price: 2,
        quotedAt: '2026-11-30T16:00:00.000Z',
      },
      simulated: true,
      createdAt: '2026-11-30T16:00:01.000Z',
      readAt: null,
    };

    await new RedisNotificationPublisher(redis, TEST_CHANNELS.notifications).publish(item);
    await waitFor('aviso en el canal del índice 1', async () =>
      suffixed.some((received) => received.id === 987_654) ? true : undefined,
    );
    await pause(300);

    expect(plain.filter((received) => received.id === 987_654)).toEqual([]);
  });
});

describe('el índice 0 queda idéntico', () => {
  it('channelForDb deja los nombres de siempre sin índice o con el 0', () => {
    for (const name of Object.values(PLAIN)) {
      expect(channelForDb(name, undefined)).toBe(name);
      expect(channelForDb(name, 0)).toBe(name);
    }
  });
});
