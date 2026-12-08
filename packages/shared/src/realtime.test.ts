import { describe, expect, it } from 'vitest';

import { FAVORITES_CHANNEL } from './favorites';
import { FUNDAMENTALS_REQUEST_CHANNEL } from './fundamentals';
import {
  MAX_WS_SUBSCRIPTIONS,
  NOTIFICATIONS_CHANNEL,
  QUOTES_CHANNEL,
  TRACKING_CHANNEL,
  WS_EVENTS,
  WS_NAMESPACE,
  channelForDb,
  quoteCacheKey,
  quoteRoom,
} from './realtime';
import { MAX_SYMBOLS_PER_REQUEST } from './symbols';

describe('quoteCacheKey', () => {
  it.each([
    ['AAPL', 'quote:AAPL'],
    ['EUR/USD', 'quote:EUR/USD'],
    ['BRK.B', 'quote:BRK.B'],
  ])('la clave de %j es %j', (symbol, expected) => {
    expect(quoteCacheKey(symbol)).toBe(expected);
  });
});

describe('quoteRoom', () => {
  it.each([
    ['AAPL', 'quote:AAPL'],
    ['BTC/USD', 'quote:BTC/USD'],
  ])('la sala de %j es %j', (symbol, expected) => {
    expect(quoteRoom(symbol)).toBe(expected);
  });
});

describe('constantes de tiempo real', () => {
  it('define el canal, el namespace y los eventos', () => {
    expect(QUOTES_CHANNEL).toBe('quotes');
    expect(WS_NAMESPACE).toBe('/realtime');
    expect(WS_EVENTS).toEqual({
      subscribe: 'subscribe',
      unsubscribe: 'unsubscribe',
      quote: 'quote',
      notification: 'notification',
      error: 'error',
    });
  });

  it('los canales de seguimiento y de avisos son "tracking" y "notifications"', () => {
    expect(TRACKING_CHANNEL).toBe('tracking');
    expect(NOTIFICATIONS_CHANNEL).toBe('notifications');
  });

  it('ningún canal de Redis se repite', () => {
    const channels = [
      QUOTES_CHANNEL,
      FAVORITES_CHANNEL,
      FUNDAMENTALS_REQUEST_CHANNEL,
      TRACKING_CHANNEL,
      NOTIFICATIONS_CHANNEL,
    ];
    expect(new Set(channels).size).toBe(channels.length);
  });

  it('el límite de suscripciones coincide con el de símbolos por petición', () => {
    expect(MAX_WS_SUBSCRIPTIONS).toBe(50);
    expect(MAX_WS_SUBSCRIPTIONS).toBe(MAX_SYMBOLS_PER_REQUEST);
  });
});

describe('channelForDb', () => {
  it.each([undefined, 0])('el índice %s (el de desarrollo) conserva el nombre de siempre', (db) => {
    for (const channel of [
      QUOTES_CHANNEL,
      FAVORITES_CHANNEL,
      FUNDAMENTALS_REQUEST_CHANNEL,
      TRACKING_CHANNEL,
      NOTIFICATIONS_CHANNEL,
    ]) {
      expect(channelForDb(channel, db)).toBe(channel);
    }
  });

  it.each([
    [1, 'quotes:db1'],
    [2, 'quotes:db2'],
    [15, 'quotes:db15'],
  ])('el índice %i usa el sufijo: %s', (db, expected) => {
    expect(channelForDb(QUOTES_CHANNEL, db)).toBe(expected);
  });

  it('cada índice da un canal distinto para cada canal base', () => {
    const channels = [
      QUOTES_CHANNEL,
      FAVORITES_CHANNEL,
      FUNDAMENTALS_REQUEST_CHANNEL,
      TRACKING_CHANNEL,
      NOTIFICATIONS_CHANNEL,
    ].flatMap((channel) => [0, 1, 2].map((db) => channelForDb(channel, db)));
    expect(new Set(channels).size).toBe(channels.length);
  });

  it('es pura y no depende de ningún otro estado', () => {
    expect(channelForDb('notifications', 2)).toBe(channelForDb('notifications', 2));
    expect(channelForDb('notifications', 2)).toBe('notifications:db2');
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rechaza un índice que no es un entero no negativo (%s)',
    (db) => {
      expect(() => channelForDb(QUOTES_CHANNEL, db)).toThrow(RangeError);
    },
  );
});
