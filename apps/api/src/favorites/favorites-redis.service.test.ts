import {
  FAVORITES_CHANNEL,
  WORKER_QUOTE_INTERVAL_KEY,
  type FavoritesEvent,
} from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChannelNamer } from '../redis/redis-channel';
import {
  FavoritesRedisService,
  parseQuoteInterval,
  type FavoritesRedis,
} from './favorites-redis.service';

/** Nombre de canales en el índice 0 (el de desarrollo): los nombres de siempre. */
const DB_0 = createChannelNamer({});
/** Nombre de canales en el índice 2 (el de los tests de integración de la API). */
const DB_2 = createChannelNamer({ options: { db: 2 } });

const EVENT: FavoritesEvent = { action: 'added', symbol: 'AAPL', at: '2026-12-02T10:00:00.000Z' };

function createRedis(overrides: Partial<FavoritesRedis> = {}): FavoritesRedis {
  return {
    status: 'ready',
    get: vi.fn().mockResolvedValue(null),
    publish: vi.fn().mockResolvedValue(1),
    ...overrides,
  };
}

describe('FavoritesRedisService', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('publish', () => {
    it('publica el evento en JSON en el canal favorites', async () => {
      const redis = createRedis();

      await expect(new FavoritesRedisService(redis, DB_0).publish(EVENT)).resolves.toBe(true);

      expect(redis.publish).toHaveBeenCalledTimes(1);
      expect(redis.publish).toHaveBeenCalledWith(FAVORITES_CHANNEL, JSON.stringify(EVENT));
      expect(FAVORITES_CHANNEL).toBe('favorites');
    });

    it('en otro índice de base de datos publica en el canal con su sufijo, no en el de siempre', async () => {
      const redis = createRedis();

      await new FavoritesRedisService(redis, DB_2).publish(EVENT);

      expect(redis.publish).toHaveBeenCalledTimes(1);
      expect(redis.publish).toHaveBeenCalledWith('favorites:db2', JSON.stringify(EVENT));
    });

    it('un evento sin símbolo (reordenado) no lleva la clave symbol', async () => {
      const redis = createRedis();
      const event: FavoritesEvent = { action: 'reordered', at: EVENT.at };

      await new FavoritesRedisService(redis, DB_0).publish(event);

      const message = JSON.parse(
        (redis.publish as ReturnType<typeof vi.fn>).mock.calls[0]?.[1],
      ) as object;
      expect(message).toEqual({ action: 'reordered', at: EVENT.at });
      expect(message).not.toHaveProperty('symbol');
    });

    it('con Redis caído no lo intenta (no espera) y devuelve false, con un aviso', async () => {
      const redis = createRedis({ status: 'reconnecting' });

      await expect(new FavoritesRedisService(redis, DB_0).publish(EVENT)).resolves.toBe(false);

      expect(redis.publish).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('No se pudo avisar al worker'));
    });

    it('si Redis falla al publicar no lanza: devuelve false y avisa', async () => {
      const redis = createRedis({
        publish: vi.fn().mockRejectedValue(new Error('Command timed out')),
      });

      await expect(new FavoritesRedisService(redis, DB_0).publish(EVENT)).resolves.toBe(false);

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Command timed out'));
    });

    it('limita los avisos: mil fallos seguidos escriben uno solo', async () => {
      const redis = createRedis({ status: 'end' });
      const service = new FavoritesRedisService(redis, DB_0);

      for (let i = 0; i < 1000; i++) await service.publish(EVENT);

      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('readQuoteInterval', () => {
    it('lee la clave del worker y la devuelve como número', async () => {
      const get = vi.fn().mockResolvedValue('900');

      await expect(
        new FavoritesRedisService(createRedis({ get }), DB_0).readQuoteInterval(),
      ).resolves.toBe(900);

      expect(get).toHaveBeenCalledWith(WORKER_QUOTE_INTERVAL_KEY);
      expect(WORKER_QUOTE_INTERVAL_KEY).toBe('worker:quote-interval-seconds');
    });

    it('si la clave no existe devuelve null', async () => {
      await expect(
        new FavoritesRedisService(createRedis(), DB_0).readQuoteInterval(),
      ).resolves.toBeNull();
    });

    it.each(['abc', '', ' ', '0', '-5', '1e3', 'NaN', 'Infinity', '12 s', '9,5'])(
      'si el valor no es válido (%j) devuelve null',
      async (value) => {
        const get = vi.fn().mockResolvedValue(value);

        await expect(
          new FavoritesRedisService(createRedis({ get }), DB_0).readQuoteInterval(),
        ).resolves.toBeNull();
      },
    );

    it('con Redis caído devuelve null sin consultar', async () => {
      const redis = createRedis({ status: 'reconnecting' });

      await expect(new FavoritesRedisService(redis, DB_0).readQuoteInterval()).resolves.toBeNull();

      expect(redis.get).not.toHaveBeenCalled();
    });

    it('si Redis falla al leer devuelve null, sin lanzar, y avisa una sola vez', async () => {
      const redis = createRedis({
        get: vi.fn().mockRejectedValue(new Error('Connection is closed.')),
      });
      const service = new FavoritesRedisService(redis, DB_0);

      await expect(service.readQuoteInterval()).resolves.toBeNull();
      await expect(service.readQuoteInterval()).resolves.toBeNull();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Connection is closed.'));
    });
  });
});

describe('parseQuoteInterval', () => {
  it.each([
    ['900', 900],
    ['60', 60],
    ['1', 1],
    ['37.5', 37.5],
    [' 120 ', 120],
    ['0.5', 0.5],
  ])('%j es %s', (value, expected) => {
    expect(parseQuoteInterval(value)).toBe(expected);
  });

  it.each([null, '', 'abc', '0', '0.0', '-1', '+5', '1e3', '5s', '.5', '5.', '0x10'])(
    '%j no es válido',
    (value) => {
      expect(parseQuoteInterval(value)).toBeNull();
    },
  );
});
