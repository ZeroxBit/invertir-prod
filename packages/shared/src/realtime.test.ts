import { describe, expect, it } from 'vitest';

import {
  MAX_WS_SUBSCRIPTIONS,
  QUOTES_CHANNEL,
  WS_EVENTS,
  WS_NAMESPACE,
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
      error: 'error',
    });
  });

  it('el límite de suscripciones coincide con el de símbolos por petición', () => {
    expect(MAX_WS_SUBSCRIPTIONS).toBe(50);
    expect(MAX_WS_SUBSCRIPTIONS).toBe(MAX_SYMBOLS_PER_REQUEST);
  });
});
