import { FAVORITES_CHANNEL, NOTIFICATIONS_CHANNEL, QUOTES_CHANNEL } from '@invertir/shared';
import { Redis } from 'ioredis';
import { afterEach, describe, expect, it } from 'vitest';

import { createChannelNamer } from './redis-channel';

describe('createChannelNamer', () => {
  const clients: Redis[] = [];
  afterEach(() => {
    for (const client of clients.splice(0)) client.disconnect();
  });
  const connection = (url: string) => {
    const client = new Redis(url, { lazyConnect: true });
    clients.push(client);
    return client;
  };

  it('el índice 0 (o sin índice en la URL) conserva los nombres de siempre', () => {
    for (const url of ['redis://localhost:6390', 'redis://localhost:6390/0']) {
      const channelName = createChannelNamer(connection(url));
      expect(channelName(QUOTES_CHANNEL)).toBe('quotes');
      expect(channelName(NOTIFICATIONS_CHANNEL)).toBe('notifications');
      expect(channelName(FAVORITES_CHANNEL)).toBe('favorites');
    }
  });

  it('otro índice: el nombre lleva el sufijo del índice de la REDIS_URL', () => {
    const channelName = createChannelNamer(connection('redis://localhost:6390/2'));
    expect(channelName(QUOTES_CHANNEL)).toBe('quotes:db2');
    expect(channelName(NOTIFICATIONS_CHANNEL)).toBe('notifications:db2');
    expect(createChannelNamer(connection('redis://localhost:6390/1'))(QUOTES_CHANNEL)).toBe(
      'quotes:db1',
    );
  });

  it('una conexión simulada sin opciones (los tests sin Redis) se comporta como el índice 0', () => {
    expect(createChannelNamer({})(QUOTES_CHANNEL)).toBe('quotes');
    expect(createChannelNamer({ options: {} })(QUOTES_CHANNEL)).toBe('quotes');
  });
});
