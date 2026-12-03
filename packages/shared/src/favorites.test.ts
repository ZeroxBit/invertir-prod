import { describe, expect, it } from 'vitest';

import {
  FAVORITABLE_TYPES,
  FAVORITES_CHANNEL,
  MAX_FAVORITES,
  WORKER_QUOTE_INTERVAL_KEY,
  isFavoritable,
  type FavoriteItem,
  type FavoritesEvent,
  type FavoritesResponse,
  type ReorderFavoritesPayload,
} from './favorites';
import { INSTRUMENT_TYPES } from './market';
import { QUOTES_CHANNEL } from './realtime';

describe('constantes de favoritos', () => {
  it('el máximo es 30', () => {
    expect(MAX_FAVORITES).toBe(30);
  });

  it('el canal de Redis es "favorites" y no choca con el de cotizaciones', () => {
    expect(FAVORITES_CHANNEL).toBe('favorites');
    expect(FAVORITES_CHANNEL).not.toBe(QUOTES_CHANNEL);
  });

  it('la clave del intervalo del worker es "worker:quote-interval-seconds"', () => {
    expect(WORKER_QUOTE_INTERVAL_KEY).toBe('worker:quote-interval-seconds');
  });

  it('solo se pueden marcar acciones y ETF', () => {
    expect(FAVORITABLE_TYPES).toEqual(['stock', 'etf']);
  });
});

describe('isFavoritable', () => {
  it.each(['stock', 'etf'] as const)('acepta %s', (type) => {
    expect(isFavoritable(type)).toBe(true);
  });

  it.each(['index', 'forex', 'crypto', 'commodity', 'bond'] as const)('rechaza %s', (type) => {
    expect(isFavoritable(type)).toBe(false);
  });

  it('decide algo para cada tipo de instrumento, y acepta exactamente FAVORITABLE_TYPES', () => {
    const accepted = INSTRUMENT_TYPES.filter((type) => isFavoritable(type));
    expect(accepted).toEqual([...FAVORITABLE_TYPES]);
  });
});

describe('contratos de favoritos', () => {
  it('un evento de alta lleva símbolo y uno de reordenación no', () => {
    const added: FavoritesEvent = { action: 'added', symbol: 'AAPL', at: '2026-12-02T15:00:00Z' };
    const reordered: FavoritesEvent = { action: 'reordered', at: '2026-12-02T15:01:00Z' };
    expect(JSON.parse(JSON.stringify(added))).toEqual(added);
    expect(JSON.parse(JSON.stringify(reordered))).toEqual({
      action: 'reordered',
      at: '2026-12-02T15:01:00Z',
    });
  });

  it('un favorito es un elemento de la portada con posición y fecha de alta', () => {
    const item: FavoriteItem = {
      instrument: {
        symbol: 'VOO',
        name: 'Vanguard S&P 500 ETF',
        exchange: 'NYSE',
        type: 'etf',
        currency: 'USD',
      },
      label: 'VOO',
      quote: null,
      sparkline: [],
      intraday: true,
      position: 0,
      addedAt: '2026-12-02T15:00:00Z',
    };
    const response: FavoritesResponse = {
      items: [item],
      max: MAX_FAVORITES,
      quoteIntervalSeconds: null,
    };
    const payload: ReorderFavoritesPayload = {
      symbols: response.items.map((i) => i.instrument.symbol),
    };
    expect(payload.symbols).toEqual(['VOO']);
    expect(response.max).toBe(30);
  });
});
