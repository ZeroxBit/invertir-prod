import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MAX_FAVORITES, type InstrumentType } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FavoritesRedisService } from './favorites-redis.service';
import type { FavoritesRepository } from './favorites.repository';
import {
  FavoritesService,
  INACTIVE_ERROR,
  LIMIT_REACHED_ERROR,
  NOT_FAVORITABLE_ERROR,
  toFavoriteItem,
} from './favorites.service';
import type { FavoriteRow, InstrumentLookup, ReorderResult } from './favorites.types';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const ADDED_AT = new Date('2026-12-01T09:30:00.000Z');

const lookup = (
  symbol: string,
  type: InstrumentType = 'stock',
  overrides: Partial<InstrumentLookup> = {},
): InstrumentLookup => ({ id: symbol.length, symbol, type, isActive: true, ...overrides });

const favoriteRow = (symbol: string, position: number): FavoriteRow => ({
  instrument: {
    symbol,
    name: `${symbol} Inc.`,
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
  },
  quote: {
    price: 100,
    change: 1,
    changePercent: 1,
    volume: 5000,
    previousClose: 99,
    dayHigh: 101,
    dayLow: 98,
    quotedAt: new Date('2026-12-02T09:59:00.000Z'),
  },
  closes: [98, 99, 100],
  position,
  addedAt: ADDED_AT,
});

describe('FavoritesService', () => {
  const list = vi.fn<FavoritesRepository['list']>();
  const findFavorite = vi.fn<FavoritesRepository['findFavorite']>();
  const findInstrument = vi.fn<FavoritesRepository['findInstrument']>();
  const add = vi.fn<FavoritesRepository['add']>();
  const remove = vi.fn<FavoritesRepository['remove']>();
  const reorder = vi.fn<FavoritesRepository['reorder']>();
  const publish = vi.fn<FavoritesRedisService['publish']>();
  const readQuoteInterval = vi.fn<FavoritesRedisService['readQuoteInterval']>();
  let service: FavoritesService;

  beforeEach(() => {
    for (const mock of [
      list,
      findFavorite,
      findInstrument,
      add,
      remove,
      reorder,
      publish,
      readQuoteInterval,
    ]) {
      mock.mockReset();
    }
    list.mockResolvedValue([]);
    findInstrument.mockImplementation((symbol) => Promise.resolve(lookup(symbol)));
    findFavorite.mockImplementation((id) => Promise.resolve(favoriteRow('AAPL', id)));
    add.mockResolvedValue('added');
    remove.mockResolvedValue(true);
    reorder.mockResolvedValue({ ok: true, changed: true });
    publish.mockResolvedValue(true);
    readQuoteInterval.mockResolvedValue(null);
    service = new FavoritesService(
      {
        list,
        findFavorite,
        findInstrument,
        add,
        remove,
        reorder,
      } as unknown as FavoritesRepository,
      { publish, readQuoteInterval } as unknown as FavoritesRedisService,
      () => NOW,
    );
  });

  describe('toFavoriteItem', () => {
    it('es el OverviewItem de la portada más la posición y la fecha en ISO', () => {
      expect(toFavoriteItem(favoriteRow('AAPL', 3))).toEqual({
        instrument: {
          symbol: 'AAPL',
          name: 'AAPL Inc.',
          exchange: 'NASDAQ',
          type: 'stock',
          currency: 'USD',
        },
        label: 'AAPL',
        quote: {
          symbol: 'AAPL',
          price: 100,
          change: 1,
          changePercent: 1,
          volume: 5000,
          previousClose: 99,
          dayHigh: 101,
          dayLow: 98,
          updatedAt: '2026-12-02T09:59:00.000Z',
        },
        sparkline: [98, 99, 100],
        intraday: true,
        position: 3,
        addedAt: '2026-12-01T09:30:00.000Z',
      });
    });

    it('un ETF de un índice lleva el nombre del índice como label y un ETF irlandés, intraday false', () => {
      expect(toFavoriteItem(favoriteRow('SPY', 0)).label).toBe('S&P 500');
      expect(toFavoriteItem(favoriteRow('CSPX.L', 0))).toMatchObject({
        label: 'CSPX.L',
        intraday: false,
      });
    });

    it('sin cotización, quote es null y el sparkline puede estar vacío', () => {
      const item = toFavoriteItem({ ...favoriteRow('AAPL', 0), quote: null, closes: [] });

      expect(item).toMatchObject({ quote: null, sparkline: [] });
    });
  });

  describe('list', () => {
    it('devuelve los favoritos en el orden del repositorio, el máximo y el intervalo del worker', async () => {
      list.mockResolvedValue([favoriteRow('AAPL', 0), favoriteRow('MSFT', 1)]);
      readQuoteInterval.mockResolvedValue(900);

      const response = await service.list();

      expect(response.items.map((item) => [item.instrument.symbol, item.position])).toEqual([
        ['AAPL', 0],
        ['MSFT', 1],
      ]);
      expect(response.max).toBe(MAX_FAVORITES);
      expect(response.max).toBe(30);
      expect(response.quoteIntervalSeconds).toBe(900);
    });

    it('sin favoritos devuelve una lista vacía', async () => {
      await expect(service.list()).resolves.toEqual({
        items: [],
        max: 30,
        quoteIntervalSeconds: null,
      });
    });

    it('quoteIntervalSeconds es null si el worker no lo publicó o Redis falla', async () => {
      readQuoteInterval.mockResolvedValue(null);

      expect((await service.list()).quoteIntervalSeconds).toBeNull();
    });
  });

  describe('add', () => {
    it('añade una acción: created true, el favorito en el cuerpo y aviso "added"', async () => {
      findFavorite.mockResolvedValue(favoriteRow('AAPL', 0));

      const { item, created } = await service.add('AAPL');

      expect(created).toBe(true);
      expect(item).toMatchObject({ position: 0, instrument: { symbol: 'AAPL' } });
      expect(add).toHaveBeenCalledWith('AAPL'.length, 30);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith({
        action: 'added',
        symbol: 'AAPL',
        at: '2026-12-02T10:00:00.000Z',
      });
    });

    it.each(['stock', 'etf'] as const)(
      'se puede añadir un instrumento de tipo %s',
      async (type) => {
        findInstrument.mockResolvedValue(lookup('XYZ', type));

        await expect(service.add('XYZ')).resolves.toMatchObject({ created: true });
      },
    );

    it('se puede añadir un ETF irlandés', async () => {
      findInstrument.mockResolvedValue(lookup('CSPX.L', 'etf'));

      await expect(service.add('CSPX.L')).resolves.toMatchObject({ created: true });
    });

    it('es idempotente: si ya estaba, created false y NO se avisa al worker', async () => {
      add.mockResolvedValue('exists');

      const { created } = await service.add('AAPL');

      expect(created).toBe(false);
      expect(publish).not.toHaveBeenCalled();
    });

    it('si ya estaba y se ha alcanzado el máximo, sigue siendo un éxito (no es un 409)', async () => {
      add.mockResolvedValue('exists');

      await expect(service.add('AAPL')).resolves.toMatchObject({ created: false });
    });

    it('responde 404 si el instrumento no existe, sin tocar la lista', async () => {
      findInstrument.mockResolvedValue(null);

      const error = await service.add('NOPE').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe('No existe el instrumento NOPE');
      expect(add).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it.each(['forex', 'crypto', 'index', 'commodity', 'bond'] as const)(
      'responde 400 si es de tipo %s: solo acciones y ETF',
      async (type) => {
        findInstrument.mockResolvedValue(lookup('XYZ', type));

        const error = await service.add('XYZ').catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe(
          'Solo se pueden añadir acciones y ETF a favoritos',
        );
        expect((error as BadRequestException).message).toBe(NOT_FAVORITABLE_ERROR);
        expect(add).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
      },
    );

    it('responde 400 si el instrumento está dado de baja', async () => {
      findInstrument.mockResolvedValue(lookup('OLDA', 'stock', { isActive: false }));

      const error = await service.add('OLDA').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(INACTIVE_ERROR);
      expect(add).not.toHaveBeenCalled();
    });

    it('el tipo se comprueba antes que si está dado de baja', async () => {
      findInstrument.mockResolvedValue(lookup('EUR/USD', 'forex', { isActive: false }));

      const error = await service.add('EUR/USD').catch((e: unknown) => e);

      expect((error as BadRequestException).message).toBe(NOT_FAVORITABLE_ERROR);
    });

    it('responde 409 al alcanzar el máximo de 30, sin avisar al worker', async () => {
      add.mockResolvedValue('limit');

      const error = await service.add('AAPL').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe('Has alcanzado el máximo de 30 favoritos');
      expect((error as ConflictException).message).toBe(LIMIT_REACHED_ERROR);
      expect(publish).not.toHaveBeenCalled();
      expect(findFavorite).not.toHaveBeenCalled();
    });

    it('si Redis falla, añadir sigue funcionando (el aviso nunca lanza)', async () => {
      publish.mockResolvedValue(false);

      await expect(service.add('AAPL')).resolves.toMatchObject({ created: true });
    });

    it('avisa DESPUÉS de confirmar el cambio y antes de leer el resultado', async () => {
      const order: string[] = [];
      add.mockImplementation(() => {
        order.push('add');
        return Promise.resolve('added');
      });
      publish.mockImplementation(() => {
        order.push('publish');
        return Promise.resolve(true);
      });
      findFavorite.mockImplementation(() => {
        order.push('find');
        return Promise.resolve(favoriteRow('AAPL', 0));
      });

      await service.add('AAPL');

      expect(order).toEqual(['add', 'publish', 'find']);
    });

    it('si otra petición lo quitó entre medias, responde 409 (el aviso de la alta ya salió)', async () => {
      findFavorite.mockResolvedValue(null);

      await expect(service.add('AAPL')).rejects.toBeInstanceOf(ConflictException);
      expect(publish).toHaveBeenCalledTimes(1);
    });
  });

  describe('remove', () => {
    it('quita un favorito y avisa al worker con "removed" y el símbolo', async () => {
      await service.remove('AAPL');

      expect(remove).toHaveBeenCalledWith('AAPL');
      expect(publish).toHaveBeenCalledWith({
        action: 'removed',
        symbol: 'AAPL',
        at: '2026-12-02T10:00:00.000Z',
      });
    });

    it('es idempotente: si no era favorito no falla y NO avisa', async () => {
      remove.mockResolvedValue(false);

      await expect(service.remove('AAPL')).resolves.toBeUndefined();

      expect(publish).not.toHaveBeenCalled();
    });

    it('quitar un instrumento que no existe tampoco falla', async () => {
      remove.mockResolvedValue(false);

      await expect(service.remove('NOPE')).resolves.toBeUndefined();
    });

    it('si Redis falla, quitar sigue funcionando', async () => {
      publish.mockResolvedValue(false);

      await expect(service.remove('AAPL')).resolves.toBeUndefined();
    });
  });

  describe('reorder', () => {
    it('reordena, avisa con "reordered" (sin símbolo) y devuelve la lista nueva', async () => {
      list.mockResolvedValue([favoriteRow('MSFT', 0), favoriteRow('AAPL', 1)]);

      const response = await service.reorder(['MSFT', 'AAPL']);

      expect(reorder).toHaveBeenCalledWith(['MSFT', 'AAPL']);
      expect(publish).toHaveBeenCalledWith({ action: 'reordered', at: '2026-12-02T10:00:00.000Z' });
      expect(publish.mock.calls[0]?.[0]).not.toHaveProperty('symbol');
      expect(response.items.map((item) => item.instrument.symbol)).toEqual(['MSFT', 'AAPL']);
    });

    it('si el orden no cambia, devuelve la lista y NO avisa', async () => {
      reorder.mockResolvedValue({ ok: true, changed: false });
      list.mockResolvedValue([favoriteRow('AAPL', 0)]);

      const response = await service.reorder(['AAPL']);

      expect(publish).not.toHaveBeenCalled();
      expect(response.items).toHaveLength(1);
    });

    it('responde 400 con el motivo si no es una permutación exacta, sin avisar ni leer la lista', async () => {
      const result: ReorderResult = {
        ok: false,
        message: 'La lista debe contener... Faltan: MSFT',
      };
      reorder.mockResolvedValue(result);

      const error = await service.reorder(['AAPL']).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe('La lista debe contener... Faltan: MSFT');
      expect(publish).not.toHaveBeenCalled();
      expect(list).not.toHaveBeenCalled();
    });

    it('un error del repositorio se propaga', async () => {
      reorder.mockRejectedValue(new Error('BD caída'));

      await expect(service.reorder(['AAPL'])).rejects.toThrow('BD caída');
    });
  });
});
