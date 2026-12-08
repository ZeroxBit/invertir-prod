import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  NEWS_DEFAULT_LIMIT,
  NEWS_FEED_CATEGORIES,
  type InstrumentType,
  type NewsStatus,
} from '@invertir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InstrumentsRepository } from '../instruments/instruments.repository';
import type { NewsRedisService } from './news-redis.service';
import { INVALID_CURSOR_ERROR, NewsService } from './news.service';
import { decodeNewsCursor, encodeNewsCursor } from './news-cursor';
import type { NewsRepository } from './news.repository';
import type { NewsArticleRecord, NewsFeedRow, NewsStatusRow } from './news.types';

/** Un cursor con cualquier JSON dentro. */
const encodeCursor = (value: unknown): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

const NOW = new Date('2026-12-08T12:00:00.000Z');
const MINUTE = 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const article = (
  id: number,
  minutesAgo = id,
  category: NewsArticleRecord['category'] = 'general',
) =>
  ({
    id,
    headline: `Titular ${id}`,
    summary: null,
    source: 'Reuters',
    url: `https://example.com/${id}`,
    publishedAt: ago(minutesAgo * MINUTE),
    category,
  }) satisfies NewsArticleRecord;

const feed = (
  category: NewsFeedRow['category'],
  status: NewsStatus,
  overrides: Partial<NewsFeedRow> = {},
): NewsFeedRow => ({
  category,
  status,
  message: null,
  fetchedAt: ago(5 * MINUTE),
  updatedAt: ago(5 * MINUTE),
  ...overrides,
});

const statusRow = (status: NewsStatus, overrides: Partial<NewsStatusRow> = {}): NewsStatusRow => ({
  status,
  message: null,
  requestedAt: null,
  fetchedAt: ago(MINUTE),
  updatedAt: ago(MINUTE),
  ...overrides,
});

const instrument = (id: number, symbol: string, type: InstrumentType) => ({ id, symbol, type });
const CATALOG = {
  AAPL: instrument(1, 'AAPL', 'stock'),
  SPY: instrument(2, 'SPY', 'etf'),
  'CSPX.L': instrument(3, 'CSPX.L', 'etf'),
  'BTC/USD': instrument(4, 'BTC/USD', 'crypto'),
  'EUR/USD': instrument(5, 'EUR/USD', 'forex'),
  SPX: instrument(6, 'SPX', 'index'),
  'VWRA.L': instrument(7, 'VWRA.L', 'etf'),
} as const;

describe('NewsService', () => {
  const findByCategories = vi.fn<NewsRepository['findByCategories']>();
  const findByInstrument = vi.fn<NewsRepository['findByInstrument']>();
  const findFeeds = vi.fn<NewsRepository['findFeeds']>();
  const findStatus = vi.fn<NewsRepository['findStatus']>();
  const recordRequest = vi.fn<NewsRepository['recordRequest']>();
  const findBySymbol = vi.fn();
  const publishRequest = vi.fn<NewsRedisService['publishRequest']>();
  let warn: ReturnType<typeof vi.spyOn>;
  let service: NewsService;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    for (const mock of [
      findByCategories,
      findByInstrument,
      findFeeds,
      findStatus,
      recordRequest,
      findBySymbol,
      publishRequest,
    ]) {
      mock.mockReset();
    }
    findByCategories.mockResolvedValue([]);
    findByInstrument.mockResolvedValue([]);
    findFeeds.mockResolvedValue([]);
    findStatus.mockResolvedValue(null);
    recordRequest.mockResolvedValue(true);
    publishRequest.mockResolvedValue(true);
    findBySymbol.mockImplementation((symbol: string) =>
      Promise.resolve((CATALOG as Record<string, unknown>)[symbol] ?? null),
    );
    service = new NewsService(
      {
        findByCategories,
        findByInstrument,
        findFeeds,
        findStatus,
        recordRequest,
      } as unknown as NewsRepository,
      { findBySymbol } as unknown as InstrumentsRepository,
      { publishRequest } as unknown as NewsRedisService,
      () => NOW,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Que no se haya tocado nada de lo que solo usa la carga bajo demanda. */
  const expectNoRequest = () => {
    expect(findStatus).not.toHaveBeenCalled();
    expect(recordRequest).not.toHaveBeenCalled();
    expect(publishRequest).not.toHaveBeenCalled();
  };

  describe('list (GET /news)', () => {
    it('sin category pide las cuatro generales, nunca company, con limit + 1 y sin posición', async () => {
      await service.list({});

      expect(findByCategories).toHaveBeenCalledWith(
        [...NEWS_FEED_CATEGORIES],
        undefined,
        NEWS_DEFAULT_LIMIT + 1,
      );
      expect(findByCategories.mock.calls[0]?.[0]).not.toContain('company');
      expect(findFeeds).toHaveBeenCalledWith([...NEWS_FEED_CATEGORIES]);
    });

    it('con category pide solo esa', async () => {
      await service.list({ category: 'crypto', limit: 5 });

      expect(findByCategories).toHaveBeenCalledWith(['crypto'], undefined, 6);
      expect(findFeeds).toHaveBeenCalledWith(['crypto']);
    });

    it('nunca pide nada al worker ni toca news_status', async () => {
      findFeeds.mockResolvedValue([feed('general', 'pending', { fetchedAt: null })]);
      await service.list({});
      await service.list({ category: 'forex' });
      expectNoRequest();
    });

    it('devuelve la página, las fechas en ISO y el cursor de la última noticia si hay más', async () => {
      findByCategories.mockResolvedValue([article(30), article(20), article(10)]);

      const response = await service.list({ limit: 2 });

      expect(response.items.map((item) => item.id)).toEqual([30, 20]);
      expect(response.items[0]?.publishedAt).toBe(ago(30 * MINUTE).toISOString());
      expect(decodeNewsCursor(response.nextCursor ?? '')).toEqual({
        t: ago(20 * MINUTE).getTime(),
        i: 20,
      });
    });

    it('sin más noticias, nextCursor es null (también con la página justa)', async () => {
      findByCategories.mockResolvedValue([article(2), article(1)]);
      expect((await service.list({ limit: 2 })).nextCursor).toBeNull();
      findByCategories.mockResolvedValue([]);
      expect(await service.list({ limit: 2 })).toMatchObject({ items: [], nextCursor: null });
    });

    it('pasa la posición del cursor al repositorio', async () => {
      const cursor = encodeNewsCursor({ publishedAt: ago(20 * MINUTE), id: 20 });

      await service.list({ cursor, limit: 10 });

      expect(findByCategories).toHaveBeenCalledWith(
        [...NEWS_FEED_CATEGORIES],
        { t: ago(20 * MINUTE).getTime(), i: 20 },
        11,
      );
    });

    it.each([
      'no-es-un-cursor',
      'abc+/=',
      encodeCursor({ i: 5 }),
      encodeCursor({ t: 1, i: 1, extra: true }),
      encodeCursor({ t: -1, i: 1 }),
      encodeCursor('hola'),
    ])('un cursor inválido (%s) da 400 y no consulta nada', async (cursor) => {
      const error = await service.list({ cursor }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(INVALID_CURSOR_ERROR);
      expect(findByCategories).not.toHaveBeenCalled();
      expect(findFeeds).not.toHaveBeenCalled();
    });

    it('el estado resume las filas de news_feeds en el orden pedido', async () => {
      findFeeds.mockResolvedValue([
        feed('merger', 'error', { message: 'merger roto', fetchedAt: ago(2 * MINUTE) }),
        feed('general', 'ready', { fetchedAt: ago(MINUTE) }),
      ]);

      expect((await service.list({})).state).toEqual({
        status: 'ready',
        message: null,
        updatedAt: ago(MINUTE).toISOString(),
        refreshing: false,
      });
    });

    it('sin filas de news_feeds: pending', async () => {
      expect((await service.list({})).state).toEqual({
        status: 'pending',
        message: null,
        updatedAt: null,
        refreshing: false,
      });
    });

    it('si falla la lectura, el error llega a quien llama (503 si es de conexión)', async () => {
      findFeeds.mockRejectedValue(new Error('base caída'));
      await expect(service.list({})).rejects.toThrow('base caída');
    });
  });

  describe('listForInstrument: ámbito', () => {
    it('instrumento inexistente: 404 y no se consulta nada más', async () => {
      await expect(service.listForInstrument('NOEXISTE', {})).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.listForInstrument('NOEXISTE', {})).rejects.toThrow(
        'No existe el instrumento NOEXISTE',
      );
      expect(findByCategories).not.toHaveBeenCalled();
      expect(findByInstrument).not.toHaveBeenCalled();
      expectNoRequest();
    });

    it('un cursor inválido da 400 antes de buscar el instrumento', async () => {
      await expect(service.listForInstrument('AAPL', { cursor: 'mal' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(findBySymbol).not.toHaveBeenCalled();
    });

    it('acción: company, con las noticias enlazadas a ella', async () => {
      findByInstrument.mockResolvedValue([article(5, 5, 'company')]);

      const response = await service.listForInstrument('AAPL', {});

      expect(response).toMatchObject({
        symbol: 'AAPL',
        scope: { kind: 'company', symbol: 'AAPL' },
      });
      expect(findByInstrument).toHaveBeenCalledWith(1, undefined, NEWS_DEFAULT_LIMIT + 1);
      expect(findByCategories).not.toHaveBeenCalled();
      expect(response.items).toHaveLength(1);
    });

    it('ETF irlandés: similar; busca el ETF de EE.UU. y la respuesta lleva el símbolo de la ficha', async () => {
      findByInstrument.mockResolvedValue([article(9, 9, 'company')]);

      const response = await service.listForInstrument('CSPX.L', {});

      expect(response.symbol).toBe('CSPX.L');
      expect(response.scope).toEqual({ kind: 'similar', symbol: 'SPY', sameIndex: true });
      expect(findBySymbol).toHaveBeenCalledWith('CSPX.L');
      expect(findBySymbol).toHaveBeenCalledWith('SPY');
      // Las noticias y la solicitud son las del ETF de EE.UU. (id 2), no las de la ficha (id 3).
      expect(findByInstrument).toHaveBeenCalledWith(2, undefined, NEWS_DEFAULT_LIMIT + 1);
      expect(findStatus).toHaveBeenCalledWith(2);
      expect(recordRequest).toHaveBeenCalledWith(2, null, NOW);
      expect(publishRequest).toHaveBeenCalledWith({ symbol: 'SPY', at: NOW.toISOString() });
    });

    it('VWRA.L: similar con sameIndex false', async () => {
      findBySymbol.mockImplementation((symbol: string) =>
        Promise.resolve(
          symbol === 'VT'
            ? instrument(8, 'VT', 'etf')
            : ((CATALOG as Record<string, unknown>)[symbol] ?? null),
        ),
      );
      const response = await service.listForInstrument('VWRA.L', {});
      expect(response.scope).toEqual({ kind: 'similar', symbol: 'VT', sameIndex: false });
    });

    it('si el ETF parecido no está en el catálogo: solo las generales, sin pedir nada', async () => {
      findBySymbol.mockImplementation((symbol: string) =>
        Promise.resolve(
          symbol === 'SPY' ? null : ((CATALOG as Record<string, unknown>)[symbol] ?? null),
        ),
      );
      findFeeds.mockResolvedValue([feed('general', 'ready')]);

      const response = await service.listForInstrument('CSPX.L', {});

      expect(response.symbol).toBe('CSPX.L');
      expect(response.scope).toEqual({ kind: 'categories', categories: ['general'] });
      expect(findByCategories).toHaveBeenCalledWith(['general'], undefined, NEWS_DEFAULT_LIMIT + 1);
      expect(findByInstrument).not.toHaveBeenCalled();
      expectNoRequest();
      expect(response.state.status).toBe('ready');
    });

    it('cripto: la categoría crypto, con el estado de news_feeds y sin pedir nada', async () => {
      findFeeds.mockResolvedValue([feed('crypto', 'loading', { fetchedAt: null })]);

      const response = await service.listForInstrument('BTC/USD', {});

      expect(response.symbol).toBe('BTC/USD');
      expect(response.scope).toEqual({ kind: 'categories', categories: ['crypto'] });
      expect(findByCategories).toHaveBeenCalledWith(['crypto'], undefined, NEWS_DEFAULT_LIMIT + 1);
      expect(response.state).toMatchObject({ status: 'loading', refreshing: true });
      expectNoRequest();
    });

    it('divisas: forex y general, y el estado sale de las dos en ese orden', async () => {
      findFeeds.mockResolvedValue([
        feed('general', 'error', { message: 'general roto' }),
        feed('forex', 'unavailable', { message: 'forex sin datos' }),
      ]);

      const response = await service.listForInstrument('EUR/USD', {});

      expect(response.scope).toEqual({ kind: 'categories', categories: ['forex', 'general'] });
      expect(findByCategories).toHaveBeenCalledWith(
        ['forex', 'general'],
        undefined,
        NEWS_DEFAULT_LIMIT + 1,
      );
      expect(findFeeds).toHaveBeenCalledWith(['forex', 'general']);
      expect(response.state).toMatchObject({ status: 'error', message: 'general roto' });
      expectNoRequest();
    });

    it('índice, materia prima y bono: las generales', async () => {
      const response = await service.listForInstrument('SPX', {});
      expect(response.scope).toEqual({ kind: 'categories', categories: ['general'] });
    });
  });

  describe('listForInstrument: carga bajo demanda', () => {
    it('sin fila: la registra, avisa al worker una vez y la respuesta refleja la solicitud', async () => {
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(statusRow('pending', { requestedAt: NOW, fetchedAt: null }));

      const response = await service.listForInstrument('AAPL', {});

      expect(recordRequest).toHaveBeenCalledTimes(1);
      expect(recordRequest).toHaveBeenCalledWith(1, null, NOW);
      expect(publishRequest).toHaveBeenCalledTimes(1);
      expect(publishRequest).toHaveBeenCalledWith({ symbol: 'AAPL', at: NOW.toISOString() });
      expect(response.state).toEqual({
        status: 'pending',
        message: null,
        updatedAt: null,
        refreshing: true,
      });
    });

    it('con datos frescos no pide nada y no relee el estado', async () => {
      findStatus.mockResolvedValue(statusRow('ready', { fetchedAt: ago(14 * MINUTE) }));

      const response = await service.listForInstrument('AAPL', {});

      expect(recordRequest).not.toHaveBeenCalled();
      expect(publishRequest).not.toHaveBeenCalled();
      expect(findStatus).toHaveBeenCalledTimes(1);
      expect(response.state).toMatchObject({ status: 'ready', refreshing: false });
    });

    it('con datos viejos (ready): pide, conserva ready, sirve las noticias y dice refreshing', async () => {
      const stale = statusRow('ready', { fetchedAt: ago(16 * MINUTE) });
      findStatus.mockResolvedValueOnce(stale).mockResolvedValueOnce({ ...stale, requestedAt: NOW });
      findByInstrument.mockResolvedValue([article(1)]);

      const response = await service.listForInstrument('AAPL', {});

      expect(recordRequest).toHaveBeenCalledWith(1, stale, NOW);
      expect(publishRequest).toHaveBeenCalledTimes(1);
      expect(response.items).toHaveLength(1);
      expect(response.state).toEqual({
        status: 'ready',
        message: null,
        updatedAt: ago(16 * MINUTE).toISOString(),
        refreshing: true,
      });
    });

    it('si otra petición se adelantó (no escribe): no avisa, pero refleja su solicitud', async () => {
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(statusRow('pending', { requestedAt: ago(500), fetchedAt: null }));
      recordRequest.mockResolvedValue(false);

      const response = await service.listForInstrument('AAPL', {});

      expect(publishRequest).not.toHaveBeenCalled();
      expect(response.state.refreshing).toBe(true);
    });

    it('con una solicitud pendiente de menos de 2 minutos: no se repite', async () => {
      findStatus.mockResolvedValue(
        statusRow('pending', { requestedAt: ago(MINUTE), fetchedAt: null }),
      );

      const response = await service.listForInstrument('AAPL', {});

      expect(recordRequest).not.toHaveBeenCalled();
      expect(publishRequest).not.toHaveBeenCalled();
      expect(response.state.refreshing).toBe(true);
    });

    it('en las páginas siguientes (con cursor) no pide nada, aunque haga falta', async () => {
      findStatus.mockResolvedValue(null);
      const cursor = encodeNewsCursor({ publishedAt: ago(20 * MINUTE), id: 20 });

      const response = await service.listForInstrument('AAPL', { cursor });

      expect(recordRequest).not.toHaveBeenCalled();
      expect(publishRequest).not.toHaveBeenCalled();
      expect(findByInstrument).toHaveBeenCalledWith(
        1,
        { t: ago(20 * MINUTE).getTime(), i: 20 },
        NEWS_DEFAULT_LIMIT + 1,
      );
      expect(response.state.status).toBe('pending');
    });

    it('las categorías (cripto, divisas) nunca registran solicitud', async () => {
      await service.listForInstrument('BTC/USD', {});
      await service.listForInstrument('EUR/USD', {});
      expectNoRequest();
    });

    it('si el aviso a Redis falla (publishRequest devuelve false), la respuesta sigue igual', async () => {
      publishRequest.mockResolvedValue(false);
      findStatus.mockResolvedValue(null);
      findByInstrument.mockResolvedValue([article(1)]);

      const response = await service.listForInstrument('AAPL', {});

      expect(response.items).toHaveLength(1);
      expect(recordRequest).toHaveBeenCalledTimes(1);
    });

    it('si no se puede registrar la solicitud: se anota y se sirven las noticias guardadas', async () => {
      const observed = statusRow('ready', { fetchedAt: ago(30 * MINUTE) });
      findStatus.mockResolvedValue(observed);
      recordRequest.mockRejectedValue(new Error('violación de una restricción'));
      findByInstrument.mockResolvedValue([article(1), article(2)]);

      const response = await service.listForInstrument('AAPL', {});

      expect(response.items).toHaveLength(2);
      expect(publishRequest).not.toHaveBeenCalled();
      expect(response.state).toMatchObject({ status: 'ready', refreshing: false });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('violación de una restricción'));
    });

    it('limita el aviso del log: muchos fallos seguidos escriben uno solo', async () => {
      findStatus.mockResolvedValue(null);
      recordRequest.mockRejectedValue(new Error('falla'));
      for (let i = 0; i < 50; i++) await service.listForInstrument('AAPL', {});
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'PrismaClientInitializationError',
        () => new Prisma.PrismaClientInitializationError('x', '6.0.0', 'P1001'),
      ],
      [
        'P1001',
        () =>
          new Prisma.PrismaClientKnownRequestError('no se alcanza', {
            code: 'P1001',
            clientVersion: '6.0.0',
          }),
      ],
      [
        'P2024 (pool agotado)',
        () =>
          new Prisma.PrismaClientKnownRequestError('pool', {
            code: 'P2024',
            clientVersion: '6.0.0',
          }),
      ],
    ])(
      'una base de datos caída al registrar (%s) NO se traga: llega a quien llama (503)',
      async (_name, make) => {
        findStatus.mockResolvedValue(null);
        const error = make();
        recordRequest.mockRejectedValue(error);

        await expect(service.listForInstrument('AAPL', {})).rejects.toBe(error);

        expect(publishRequest).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
      },
    );

    it('si falla la lectura del estado o de las noticias, el error llega a quien llama', async () => {
      findStatus.mockRejectedValue(new Error('no se puede leer'));
      await expect(service.listForInstrument('AAPL', {})).rejects.toThrow('no se puede leer');

      findStatus.mockResolvedValue(statusRow('ready'));
      findByInstrument.mockRejectedValue(new Error('noticias rotas'));
      await expect(service.listForInstrument('AAPL', {})).rejects.toThrow('noticias rotas');
    });

    it('error, unavailable: el estado lleva el motivo', async () => {
      findStatus.mockResolvedValue(
        statusRow('unavailable', { message: 'Falta la clave de Finnhub', updatedAt: ago(MINUTE) }),
      );

      const response = await service.listForInstrument('AAPL', {});

      expect(response.state).toMatchObject({
        status: 'unavailable',
        message: 'Falta la clave de Finnhub',
      });
      expect(recordRequest).not.toHaveBeenCalled();
    });

    it('devuelve el cursor de la última noticia de la página si hay más', async () => {
      findStatus.mockResolvedValue(statusRow('ready'));
      findByInstrument.mockResolvedValue([article(30), article(20), article(10)]);

      const response = await service.listForInstrument('AAPL', { limit: 2 });

      expect(response.items.map((item) => item.id)).toEqual([30, 20]);
      expect(decodeNewsCursor(response.nextCursor ?? '')).toEqual({
        t: ago(20 * MINUTE).getTime(),
        i: 20,
      });
    });
  });
});
