import { describe, expect, it } from 'vitest';

import {
  DATA_KIND_SETTING,
  type MarketDataAdmin,
  type MarketDataCounts,
  type SettingsStore,
} from './data-kind';
import { previewReset, resetMarketData, type RedisQuoteKeys } from './reset';

function setup(options: { stored?: string; keys?: string[] } = {}) {
  const calls: string[] = [];
  const values = new Map<string, string>();
  if (options.stored) values.set(DATA_KIND_SETTING, options.stored);
  const counts: MarketDataCounts = { candles1m: 100, candles1d: 20, quotesLatest: 3 };
  let keys = options.keys ?? ['quote:AAPL', 'quote:BTC/USD'];

  const admin: MarketDataAdmin = {
    hasCandles: async () => true,
    counts: async () => counts,
    truncate: async () => {
      calls.push('truncate');
    },
  };
  const settings: SettingsStore = {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      calls.push(`set ${key}=${value}`);
      values.set(key, value);
    },
  };
  const redis: RedisQuoteKeys = {
    scanKeys: async (pattern) => {
      calls.push(`scan ${pattern}`);
      return keys;
    },
    deleteKeys: async (toDelete) => {
      calls.push(`del ${toDelete.join(',')}`);
      const deleted = toDelete.length;
      keys = [];
      return deleted;
    },
  };
  return { admin, settings, redis, calls, values };
}

describe('previewReset', () => {
  it('cuenta lo que se borraría sin tocar nada', async () => {
    const { admin, settings, redis, calls } = setup({ stored: 'mock' });

    const preview = await previewReset({ admin, settings, redis, provider: 'live' });

    expect(preview).toEqual({
      counts: { candles1m: 100, candles1d: 20, quotesLatest: 3 },
      quoteKeys: 2,
      currentKind: 'mock',
      newKind: 'real',
    });
    expect(calls).toEqual(['scan quote:*']);
  });

  it('sin tipo registrado devuelve undefined', async () => {
    const { admin, settings, redis } = setup();

    expect(
      (await previewReset({ admin, settings, redis, provider: 'mock' })).currentKind,
    ).toBeUndefined();
  });
});

describe('resetMarketData', () => {
  it('vacía las tablas, borra las claves quote:* y registra el tipo según el proveedor', async () => {
    const { admin, settings, redis, calls, values } = setup({ stored: 'mock' });

    const result = await resetMarketData({ admin, settings, redis, provider: 'twelvedata' });

    expect(result).toEqual({ deletedKeys: 2 });
    expect(calls).toEqual([
      'truncate',
      'scan quote:*',
      'del quote:AAPL,quote:BTC/USD',
      'set market_data_kind=real',
    ]);
    expect(values.get(DATA_KIND_SETTING)).toBe('real');
  });

  it('sin claves en Redis no llama a DEL', async () => {
    const { admin, settings, redis, calls } = setup({ keys: [] });

    const result = await resetMarketData({ admin, settings, redis, provider: 'mock' });

    expect(result.deletedKeys).toBe(0);
    expect(calls.some((call) => call.startsWith('del'))).toBe(false);
    expect(calls.at(-1)).toBe('set market_data_kind=mock');
  });
});
