import { NOTIFICATIONS_CHANNEL, channelForDb, type NotificationItem } from '@invertir/shared';
import { describe, expect, it, vi } from 'vitest';

import { RedisNotificationPublisher } from './notification-publisher';

const ITEM: NotificationItem = {
  id: 7,
  alertId: 3,
  data: {
    condition: { kind: 'price', direction: 'above', threshold: '200' },
    symbol: 'AAPL',
    name: 'Apple Inc.',
    currency: 'USD',
    value: 201,
    reference: 200,
    price: 201,
    quotedAt: '2026-11-30T16:00:00.000Z',
  },
  simulated: false,
  createdAt: '2026-11-30T16:00:01.000Z',
  readAt: null,
};

describe('RedisNotificationPublisher', () => {
  it('publica el NotificationItem en JSON en el canal que se le da', async () => {
    const publish = vi.fn(async () => 1);

    await new RedisNotificationPublisher({ publish }, NOTIFICATIONS_CHANNEL).publish(ITEM);

    expect(publish).toHaveBeenCalledWith('notifications', JSON.stringify(ITEM));
  });

  it('con el canal de otro índice de Redis publica en ese, no en el de desarrollo', async () => {
    const publish = vi.fn(async () => 1);

    await new RedisNotificationPublisher(
      { publish },
      channelForDb(NOTIFICATIONS_CHANNEL, 1),
    ).publish(ITEM);

    expect(publish).toHaveBeenCalledWith('notifications:db1', JSON.stringify(ITEM));
  });

  it('propaga el error de Redis', async () => {
    const publisher = new RedisNotificationPublisher(
      {
        publish: async () => {
          throw new Error('Redis caído');
        },
      },
      NOTIFICATIONS_CHANNEL,
    );

    await expect(publisher.publish(ITEM)).rejects.toThrow('Redis caído');
  });

  it('no espera a un Redis que no responde: falla pasado el tiempo máximo', async () => {
    vi.useFakeTimers();
    try {
      const publisher = new RedisNotificationPublisher(
        { publish: () => new Promise(() => {}) },
        NOTIFICATIONS_CHANNEL,
        5000,
      );

      const result = publisher.publish(ITEM);
      const assertion = expect(result).rejects.toThrow('Redis no respondió en 5000 ms');
      await vi.advanceTimersByTimeAsync(5000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
