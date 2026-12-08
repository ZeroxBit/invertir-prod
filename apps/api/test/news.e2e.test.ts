import { BadRequestException, NotFoundException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  NEWS_DEFAULT_LIMIT,
  NEWS_MAX_LIMIT,
  type ApiErrorBody,
  type InstrumentNewsResponse,
  type NewsResponse,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { INVALID_CURSOR_ERROR, NewsService } from '../src/news/news.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP de las noticias con el servicio y Redis simulados (sin BD ni Redis reales). */

const response: NewsResponse = {
  items: [
    {
      id: 7,
      headline: 'Fed holds rates steady',
      summary: null,
      source: 'Reuters',
      url: 'https://finnhub.io/api/news?id=abc',
      publishedAt: '2026-12-08T15:00:00.000Z',
      category: 'general',
    },
  ],
  nextCursor: 'abc',
  state: {
    status: 'ready',
    message: null,
    updatedAt: '2026-12-08T15:10:00.000Z',
    refreshing: false,
  },
};

const forInstrument = (symbol: string): InstrumentNewsResponse => ({
  symbol,
  scope: { kind: 'categories', categories: ['crypto'] },
  items: response.items,
  nextCursor: null,
  state: response.state,
});

describe('Noticias (HTTP, servicio y Redis simulados)', () => {
  let app: INestApplication;
  const news = {
    list: vi.fn<NewsService['list']>(),
    listForInstrument: vi.fn<NewsService['listForInstrument']>(),
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(NewsService)
        .useValue(news),
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    news.list.mockReset().mockResolvedValue(response);
    news.listForInstrument
      .mockReset()
      .mockImplementation((symbol) => Promise.resolve(forInstrument(symbol)));
  });

  describe('GET /api/v1/news', () => {
    it('200 con la página, el cursor y el estado, y Cache-Control no-store', async () => {
      const result = await http().get('/api/v1/news').expect(200);

      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.body as NewsResponse).toEqual(response);
    });

    it('category, limit y cursor llegan al servicio ya convertidos', async () => {
      await http().get('/api/v1/news?category=crypto&limit=5&cursor=abc_-').expect(200);

      expect(news.list).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'crypto', limit: 5, cursor: 'abc_-' }),
      );
    });

    it('sin parámetros no impone nada (los valores por defecto los pone el servicio)', async () => {
      await http().get('/api/v1/news').expect(200);
      expect(news.list).toHaveBeenCalledWith({});
      expect(NEWS_DEFAULT_LIMIT).toBe(20);
    });

    it.each([
      ['category=company', 'category debe ser una de: general, crypto, forex, merger'],
      ['category=GENERAL', 'category debe ser una de: general, crypto, forex, merger'],
      ['category=', 'category debe ser una de: general, crypto, forex, merger'],
      ['limit=0', `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`],
      [
        `limit=${NEWS_MAX_LIMIT + 1}`,
        `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`,
      ],
      ['limit=abc', `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`],
      ['limit=1.5', `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`],
      ['limit=1&limit=2', `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`],
      [`cursor=${'x'.repeat(201)}`, 'cursor no es válido'],
      ['desconocido=1', 'El parámetro "desconocido" no es válido para este endpoint'],
      ['symbol=AAPL', 'El parámetro "symbol" no es válido para este endpoint'],
    ])('400 con %s, con el mensaje en español', async (query, message) => {
      const result = await http().get(`/api/v1/news?${query}`).expect(400);

      expect((result.body as ApiErrorBody).message).toContain(message);
      expect(result.headers['cache-control']).toBeUndefined();
      expect(news.list).not.toHaveBeenCalled();
    });

    it('un cursor que no es de la API: el 400 lo da el servicio', async () => {
      news.list.mockRejectedValue(new BadRequestException(INVALID_CURSOR_ERROR));

      const result = await http().get('/api/v1/news?cursor=manipulado').expect(400);

      expect((result.body as ApiErrorBody).message).toBe(INVALID_CURSOR_ERROR);
    });
  });

  describe('GET /api/v1/instruments/:symbol/news', () => {
    it('200 con no-store y el símbolo normalizado', async () => {
      const result = await http().get('/api/v1/instruments/aapl/news').expect(200);

      expect(result.headers['cache-control']).toBe('no-store');
      expect((result.body as InstrumentNewsResponse).symbol).toBe('AAPL');
      expect(news.listForInstrument).toHaveBeenCalledWith('AAPL', {});
    });

    it('los símbolos con barra funcionan con la barra codificada', async () => {
      const result = await http().get('/api/v1/instruments/BTC%2FUSD/news?limit=3').expect(200);

      expect((result.body as InstrumentNewsResponse).symbol).toBe('BTC/USD');
      expect(news.listForInstrument).toHaveBeenCalledWith(
        'BTC/USD',
        expect.objectContaining({ limit: 3 }),
      );
    });

    it('también los de otras bolsas (CSPX.L) y las clases de acciones (BRK.B)', async () => {
      await http().get('/api/v1/instruments/CSPX.L/news').expect(200);
      await http().get('/api/v1/instruments/BRK.B/news').expect(200);
      expect(news.listForInstrument.mock.calls.map(([symbol]) => symbol)).toEqual([
        'CSPX.L',
        'BRK.B',
      ]);
    });

    it('404 si el instrumento no existe', async () => {
      news.listForInstrument.mockRejectedValue(
        new NotFoundException('No existe el instrumento ZZZ'),
      );

      const result = await http().get('/api/v1/instruments/ZZZ/news').expect(404);

      expect((result.body as ApiErrorBody).message).toBe('No existe el instrumento ZZZ');
      expect(result.headers['cache-control']).toBeUndefined();
    });

    it('400 con un símbolo inválido', async () => {
      await http().get('/api/v1/instruments/AA$PL/news').expect(400);
      expect(news.listForInstrument).not.toHaveBeenCalled();
    });

    it.each([
      ['category=general', 'El parámetro "category" no es válido para este endpoint'],
      ['limit=0', `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`],
      [
        `limit=${NEWS_MAX_LIMIT + 1}`,
        `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`,
      ],
      [`cursor=${'x'.repeat(201)}`, 'cursor no es válido'],
    ])('400 con %s', async (query, message) => {
      const result = await http().get(`/api/v1/instruments/AAPL/news?${query}`).expect(400);

      expect((result.body as ApiErrorBody).message).toContain(message);
      expect(news.listForInstrument).not.toHaveBeenCalled();
    });
  });

  describe('no choca con el resto de rutas', () => {
    it('GET /news no se confunde con /instruments/news ni al revés', async () => {
      await http().get('/api/v1/news').expect(200);
      expect(news.list).toHaveBeenCalledTimes(1);
      expect(news.listForInstrument).not.toHaveBeenCalled();
    });
  });
});
