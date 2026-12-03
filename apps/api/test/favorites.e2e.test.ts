import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  FAVORITES_CHANNEL,
  WORKER_QUOTE_INTERVAL_KEY,
  type ApiErrorBody,
  type FavoriteItem,
  type FavoritesResponse,
  type InstrumentType,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CLOCK } from '../src/common/clock';
import { FavoritesRepository } from '../src/favorites/favorites.repository';
import type { FavoriteRow, InstrumentLookup } from '../src/favorites/favorites.types';
import { PrismaService } from '../src/prisma/prisma.service';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP de los favoritos con el repositorio y Redis simulados (sin BD ni Redis reales). */

const NOW = new Date('2026-12-02T10:00:00.000Z');

const row = (symbol: string, position: number): FavoriteRow => ({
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
  addedAt: new Date('2026-12-01T09:30:00.000Z'),
});

describe('Favoritos (HTTP, repositorio y Redis simulados)', () => {
  let app: INestApplication;
  const redis = createFakeRedis();
  const list = vi.fn<FavoritesRepository['list']>();
  const findFavorite = vi.fn<FavoritesRepository['findFavorite']>();
  const findInstrument = vi.fn<FavoritesRepository['findInstrument']>();
  const add = vi.fn<FavoritesRepository['add']>();
  const remove = vi.fn<FavoritesRepository['remove']>();
  const reorder = vi.fn<FavoritesRepository['reorder']>();

  const instrument = (symbol: string, type: InstrumentType, isActive = true): InstrumentLookup => ({
    id: 1,
    symbol,
    type,
    isActive,
  });

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(FavoritesRepository)
        .useValue({ list, findFavorite, findInstrument, add, remove, reorder })
        .overrideProvider(CLOCK)
        .useValue(() => NOW),
      redis,
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const mock of [list, findFavorite, findInstrument, add, remove, reorder]) mock.mockReset();
    redis.commands.status = 'ready';
    redis.commands.get.mockReset().mockResolvedValue(null);
    redis.commands.publish.mockReset().mockResolvedValue(1);
    list.mockResolvedValue([]);
    findInstrument.mockImplementation((symbol) => Promise.resolve(instrument(symbol, 'stock')));
    findFavorite.mockResolvedValue(row('AAPL', 0));
    add.mockResolvedValue('added');
    remove.mockResolvedValue(true);
    reorder.mockResolvedValue({ ok: true, changed: true });
  });

  describe('GET /api/v1/favorites', () => {
    it('responde con los favoritos, el máximo y el intervalo del worker, con no-store', async () => {
      list.mockResolvedValue([row('AAPL', 0), row('MSFT', 1)]);
      redis.commands.get.mockResolvedValue('900');

      const response = await request(app.getHttpServer()).get('/api/v1/favorites').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as FavoritesResponse;
      expect(body.max).toBe(30);
      expect(body.quoteIntervalSeconds).toBe(900);
      expect(body.items.map((item) => [item.instrument.symbol, item.position])).toEqual([
        ['AAPL', 0],
        ['MSFT', 1],
      ]);
      expect(body.items[0]).toMatchObject({
        label: 'AAPL',
        sparkline: [98, 99, 100],
        intraday: true,
        addedAt: '2026-12-01T09:30:00.000Z',
        quote: { symbol: 'AAPL', price: 100, updatedAt: '2026-12-02T09:59:00.000Z' },
      });
      expect(redis.commands.get).toHaveBeenCalledWith(WORKER_QUOTE_INTERVAL_KEY);
    });

    it('sin favoritos y sin intervalo publicado: lista vacía y quoteIntervalSeconds null', async () => {
      const response = await request(app.getHttpServer()).get('/api/v1/favorites').expect(200);

      expect(response.body).toEqual({ items: [], max: 30, quoteIntervalSeconds: null });
    });

    it.each(['abc', '0', '-3', ''])('un intervalo no válido (%j) sale como null', async (value) => {
      redis.commands.get.mockResolvedValue(value);

      const response = await request(app.getHttpServer()).get('/api/v1/favorites').expect(200);

      expect((response.body as FavoritesResponse).quoteIntervalSeconds).toBeNull();
    });

    it('con Redis caído responde igual, con quoteIntervalSeconds null', async () => {
      redis.commands.status = 'reconnecting';
      list.mockResolvedValue([row('AAPL', 0)]);

      const response = await request(app.getHttpServer()).get('/api/v1/favorites').expect(200);

      expect((response.body as FavoritesResponse).quoteIntervalSeconds).toBeNull();
      expect((response.body as FavoritesResponse).items).toHaveLength(1);
    });
  });

  describe('PUT /api/v1/favorites/:symbol', () => {
    it('201 cuando se añade: el cuerpo es el favorito, con no-store, y se avisa al worker', async () => {
      const response = await request(app.getHttpServer()).put('/api/v1/favorites/AAPL').expect(201);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as FavoriteItem).toMatchObject({
        instrument: { symbol: 'AAPL' },
        position: 0,
        label: 'AAPL',
        sparkline: [98, 99, 100],
      });
      expect(redis.commands.publish).toHaveBeenCalledTimes(1);
      expect(redis.commands.publish).toHaveBeenCalledWith(
        FAVORITES_CHANNEL,
        JSON.stringify({ action: 'added', symbol: 'AAPL', at: '2026-12-02T10:00:00.000Z' }),
      );
    });

    it('200 si ya estaba (idempotente), con el mismo cuerpo y SIN avisar al worker', async () => {
      add.mockResolvedValue('exists');

      const response = await request(app.getHttpServer()).put('/api/v1/favorites/AAPL').expect(200);

      expect((response.body as FavoriteItem).instrument.symbol).toBe('AAPL');
      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('normaliza el símbolo (minúsculas y espacios)', async () => {
      await request(app.getHttpServer()).put('/api/v1/favorites/%20aapl%20').expect(201);

      expect(findInstrument).toHaveBeenCalledWith('AAPL');
    });

    it('acepta un ETF irlandés (símbolo con punto)', async () => {
      findInstrument.mockResolvedValue(instrument('CSPX.L', 'etf'));
      findFavorite.mockResolvedValue({
        ...row('CSPX.L', 0),
        instrument: { ...row('CSPX.L', 0).instrument, type: 'etf' },
      });

      const response = await request(app.getHttpServer())
        .put('/api/v1/favorites/CSPX.L')
        .expect(201);

      expect((response.body as FavoriteItem).intraday).toBe(false);
    });

    it('404 si el instrumento no existe', async () => {
      findInstrument.mockResolvedValue(null);

      const response = await request(app.getHttpServer()).put('/api/v1/favorites/NOPE').expect(404);

      expect(response.body).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'No existe el instrumento NOPE',
      });
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it.each([
      ['EUR%2FUSD', 'EUR/USD', 'forex'],
      ['BTC%2FUSD', 'BTC/USD', 'crypto'],
    ] as const)(
      '400 con el mensaje exacto si es %s (%s): solo acciones y ETF',
      async (path, symbol, type) => {
        findInstrument.mockResolvedValue(instrument(symbol, type));

        const response = await request(app.getHttpServer())
          .put(`/api/v1/favorites/${path}`)
          .expect(400);

        expect(findInstrument).toHaveBeenCalledWith(symbol); // Express 5 decodifica la barra
        expect(response.body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Solo se pueden añadir acciones y ETF a favoritos',
        });
        expect(add).not.toHaveBeenCalled();
      },
    );

    it('400 si el instrumento está dado de baja', async () => {
      findInstrument.mockResolvedValue(instrument('OLDA', 'stock', false));

      const response = await request(app.getHttpServer()).put('/api/v1/favorites/OLDA').expect(400);

      expect((response.body as ApiErrorBody).message).toMatch(/dado de baja/);
    });

    it('409 al alcanzar el máximo, con el mensaje exacto y sin avisar al worker', async () => {
      add.mockResolvedValue('limit');

      const response = await request(app.getHttpServer()).put('/api/v1/favorites/AAPL').expect(409);

      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'Has alcanzado el máximo de 30 favoritos',
      });
      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('400 con un símbolo inválido, sin consultar nada', async () => {
      await request(app.getHttpServer()).put('/api/v1/favorites/A%24').expect(400);

      expect(findInstrument).not.toHaveBeenCalled();
    });

    it('si Redis está caído, añadir funciona igual (201) y no se publica', async () => {
      redis.commands.status = 'reconnecting';

      await request(app.getHttpServer()).put('/api/v1/favorites/AAPL').expect(201);

      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('si Redis falla al publicar, añadir funciona igual (201)', async () => {
      redis.commands.publish.mockRejectedValue(new Error('Command timed out'));

      await request(app.getHttpServer()).put('/api/v1/favorites/AAPL').expect(201);
    });
  });

  describe('DELETE /api/v1/favorites/:symbol', () => {
    it('204 sin cuerpo y con no-store; avisa al worker', async () => {
      const response = await request(app.getHttpServer())
        .delete('/api/v1/favorites/AAPL')
        .expect(204);

      expect(response.text).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(remove).toHaveBeenCalledWith('AAPL');
      expect(redis.commands.publish).toHaveBeenCalledWith(
        FAVORITES_CHANNEL,
        JSON.stringify({ action: 'removed', symbol: 'AAPL', at: '2026-12-02T10:00:00.000Z' }),
      );
    });

    it('204 también si no era favorito (idempotente) y NO avisa', async () => {
      remove.mockResolvedValue(false);

      await request(app.getHttpServer()).delete('/api/v1/favorites/AAPL').expect(204);

      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('204 aunque el símbolo no exista como instrumento', async () => {
      remove.mockResolvedValue(false);

      await request(app.getHttpServer()).delete('/api/v1/favorites/NOPE').expect(204);
    });

    it('400 con un símbolo inválido', async () => {
      await request(app.getHttpServer()).delete('/api/v1/favorites/A%24').expect(400);
      expect(remove).not.toHaveBeenCalled();
    });

    it('con Redis caído quitar funciona igual', async () => {
      redis.commands.status = 'end';

      await request(app.getHttpServer()).delete('/api/v1/favorites/AAPL').expect(204);
    });
  });

  describe('PUT /api/v1/favorites/order', () => {
    it('reordena y devuelve la lista, con no-store; avisa con "reordered"', async () => {
      list.mockResolvedValue([row('MSFT', 0), row('AAPL', 1)]);

      const response = await request(app.getHttpServer())
        .put('/api/v1/favorites/order')
        .send({ symbols: ['MSFT', 'AAPL'] })
        .expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(reorder).toHaveBeenCalledWith(['MSFT', 'AAPL']);
      expect(
        (response.body as FavoritesResponse).items.map((item) => item.instrument.symbol),
      ).toEqual(['MSFT', 'AAPL']);
      expect(redis.commands.publish).toHaveBeenCalledWith(
        FAVORITES_CHANNEL,
        JSON.stringify({ action: 'reordered', at: '2026-12-02T10:00:00.000Z' }),
      );
    });

    it('"order" no se confunde con un símbolo: no se busca ningún instrumento llamado ORDER', async () => {
      await request(app.getHttpServer())
        .put('/api/v1/favorites/order')
        .send({ symbols: ['AAPL'] })
        .expect(200);

      expect(findInstrument).not.toHaveBeenCalled();
      expect(add).not.toHaveBeenCalled();
    });

    it('normaliza los símbolos del cuerpo', async () => {
      await request(app.getHttpServer())
        .put('/api/v1/favorites/order')
        .send({ symbols: [' msft ', 'aapl'] })
        .expect(200);

      expect(reorder).toHaveBeenCalledWith(['MSFT', 'AAPL']);
    });

    it('400 con el motivo si no es una permutación exacta, sin avisar al worker', async () => {
      reorder.mockResolvedValue({
        ok: false,
        message: 'La lista debe contener exactamente... Faltan: MSFT',
      });

      const response = await request(app.getHttpServer())
        .put('/api/v1/favorites/order')
        .send({ symbols: ['AAPL'] })
        .expect(400);

      expect(response.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'La lista debe contener exactamente... Faltan: MSFT',
      });
      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('sin cambios de orden devuelve 200 y no avisa', async () => {
      reorder.mockResolvedValue({ ok: true, changed: false });

      await request(app.getHttpServer())
        .put('/api/v1/favorites/order')
        .send({ symbols: ['AAPL'] })
        .expect(200);

      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it.each([
      ['sin cuerpo', undefined, /debe ser una lista de símbolos/],
      ['symbols que no es una lista', { symbols: 'AAPL' }, /debe ser una lista de símbolos/],
      [
        'un símbolo inválido',
        { symbols: ['AAPL', 'A$'] },
        /El símbolo número 2 de symbols no es válido/,
      ],
      [
        'más de 30 símbolos',
        { symbols: Array.from({ length: 31 }, (_unused, i) => `S${i}`) },
        /como máximo 30 símbolos/,
      ],
    ])('400 en español con %s', async (_name, body, expected) => {
      const response = await request(app.getHttpServer())
        .put('/api/v1/favorites/order')
        .send(body)
        .expect(400);

      expect((response.body as ApiErrorBody).message).toEqual([expect.stringMatching(expected)]);
      expect(reorder).not.toHaveBeenCalled();
    });
  });
});
