import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  FAVORITES_CHANNEL,
  MAX_FAVORITES,
  WORKER_QUOTE_INTERVAL_KEY,
  type ApiErrorBody,
  type FavoriteItem,
  type FavoritesEvent,
  type FavoritesResponse,
} from '@invertir/shared';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  AAPL_1D,
  CSPX_1D,
  FAVORITE_CANDIDATES,
  NOW,
  QUOTES,
  SPY_1D,
  assertTestDatabase,
  seedDatabase,
} from './seed';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const closes = (candles: readonly { close: number }[]) => candles.slice(-30).map((c) => c.close);

describe('Favoritos (integración: API real + PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  /** Conexiones propias de los tests: una para sembrar claves y otra suscrita al canal `favorites`. */
  let redis: Redis;
  let subscriber: Redis;
  let events: FavoritesEvent[];

  const http = (method: 'get' | 'put' | 'delete', path: string) =>
    request(baseUrl)[method](`/api/v1/favorites${path}`);
  const put = (symbol: string) => http('put', `/${encodeURIComponent(symbol)}`);
  const remove = (symbol: string) => http('delete', `/${encodeURIComponent(symbol)}`);
  const reorder = (symbols: unknown) => http('put', '/order').send({ symbols });
  const list = async (): Promise<FavoritesResponse> =>
    (await http('get', '').expect(200)).body as FavoritesResponse;
  const symbolsOf = async (): Promise<string[]> =>
    (await list()).items.map((item) => item.instrument.symbol);
  const positionsOf = async (): Promise<number[]> =>
    (await list()).items.map((item) => item.position);
  const rangeTo = (n: number) => Array.from({ length: n }, (_unused, i) => i);
  /** Espera a que lleguen `count` avisos (o falla pasado el tiempo). */
  const waitForEvents = async (count: number): Promise<FavoritesEvent[]> => {
    const deadline = Date.now() + 3000;
    while (events.length < count) {
      if (Date.now() > deadline)
        throw new Error(`Solo llegaron ${events.length} de ${count} avisos`);
      await sleep(10);
    }
    return events;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(() => NOW)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    // Escuchando de verdad: las pruebas de concurrencia lanzan decenas de peticiones a la vez.
    await app.listen(0);
    baseUrl = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;

    prisma = app.get(PrismaService);
    await assertTestDatabase(prisma);
    await seedDatabase(prisma);

    redis = new Redis(TEST_REDIS_URL);
    expect(redis.options.db).toBe(TEST_REDIS_DB); // solo se toca el índice 2
    await redis.flushdb();
    subscriber = new Redis(TEST_REDIS_URL);
    events = [];
    subscriber.on('message', (channel, message) => {
      if (channel !== FAVORITES_CHANNEL) return;
      const received = JSON.parse(message) as FavoritesEvent;
      // Los canales de pub/sub son de TODO el servidor Redis, no de un índice: si otra API (la de
      // desarrollo) publica en el mismo canal, su aviso llegaría aquí. Los de esta API llevan la hora
      // del reloj de los tests (NOW); los demás, la real.
      if (Math.abs(Date.parse(received.at) - NOW.getTime()) < 24 * 60 * 60 * 1000) {
        events.push(received);
      }
    });
    await subscriber.subscribe(FAVORITES_CHANNEL);
  });

  afterAll(async () => {
    await prisma.favorite.deleteMany();
    await app.close();
    redis.disconnect();
    subscriber.disconnect();
  });

  beforeEach(async () => {
    await prisma.favorite.deleteMany();
    await redis.del(WORKER_QUOTE_INTERVAL_KEY);
    events.length = 0;
  });

  describe('flujo completo', () => {
    it('añadir, listar en orden, reordenar y borrar con recompactado', async () => {
      const added = await put('AAPL').expect(201);
      expect(added.headers['cache-control']).toBe('no-store');
      expect((added.body as FavoriteItem).position).toBe(0);
      await put('MSFT').expect(201);
      await put('SPY').expect(201);
      await put('NVDA').expect(201);

      expect(await symbolsOf()).toEqual(['AAPL', 'MSFT', 'SPY', 'NVDA']);
      expect(await positionsOf()).toEqual([0, 1, 2, 3]);

      const reordered = await reorder(['NVDA', 'AAPL', 'SPY', 'MSFT']).expect(200);
      expect(
        (reordered.body as FavoritesResponse).items.map((item) => item.instrument.symbol),
      ).toEqual(['NVDA', 'AAPL', 'SPY', 'MSFT']);
      expect(await positionsOf()).toEqual([0, 1, 2, 3]);

      // Borrar uno del medio recompacta: 0, 1, 2 sin huecos.
      const removed = await remove('AAPL').expect(204);
      expect(removed.headers['cache-control']).toBe('no-store');
      expect(await symbolsOf()).toEqual(['NVDA', 'SPY', 'MSFT']);
      expect(await positionsOf()).toEqual([0, 1, 2]);

      // Borrar el primero también.
      await remove('NVDA').expect(204);
      expect(await symbolsOf()).toEqual(['SPY', 'MSFT']);
      expect(await positionsOf()).toEqual([0, 1]);

      // Lo siguiente que se añade va al final, en la siguiente posición libre.
      const next = await put('TSLA').expect(201);
      expect((next.body as FavoriteItem).position).toBe(2);
      expect(await symbolsOf()).toEqual(['SPY', 'MSFT', 'TSLA']);
    });

    it('añadir es idempotente: 200, misma posición y sin duplicados', async () => {
      await put('AAPL').expect(201);
      await put('MSFT').expect(201);

      const again = await put('AAPL').expect(200);

      expect((again.body as FavoriteItem).position).toBe(0);
      expect(await symbolsOf()).toEqual(['AAPL', 'MSFT']);
    });

    it('borrar es idempotente: 204 aunque no fuera favorito, y aunque el instrumento no exista', async () => {
      await remove('AAPL').expect(204);
      await remove('NOPE').expect(204);
      await put('AAPL').expect(201);
      await remove('AAPL').expect(204);
      await remove('AAPL').expect(204);

      expect(await symbolsOf()).toEqual([]);
    });

    it('las posiciones empiezan en 0 y son contiguas aunque se mezclen altas y bajas', async () => {
      for (const symbol of ['AAPL', 'MSFT', 'SPY', 'NVDA', 'TSLA']) await put(symbol).expect(201);
      await remove('SPY').expect(204);
      await put('XLK').expect(201);
      await remove('AAPL').expect(204);

      expect(await symbolsOf()).toEqual(['MSFT', 'NVDA', 'TSLA', 'XLK']);
      expect(await positionsOf()).toEqual([0, 1, 2, 3]);
    });

    it('al borrar un instrumento (cascada) desaparece de los favoritos', async () => {
      await prisma.instrument.create({
        data: {
          symbol: 'TEMP',
          name: 'Temporal',
          exchange: 'NYSE',
          type: 'stock',
          currency: 'USD',
        },
      });
      await put('AAPL').expect(201);
      await put('TEMP').expect(201);

      await prisma.instrument.delete({ where: { symbol: 'TEMP' } });

      expect(await symbolsOf()).toEqual(['AAPL']);
    });
  });

  describe('GET /favorites', () => {
    it('lista vacía, el máximo de 30, sin intervalo del worker y con no-store', async () => {
      const response = await http('get', '').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({ items: [], max: 30, quoteIntervalSeconds: null });
    });

    it('cada favorito trae el mismo elemento que la portada: resumen, cotización, sparkline e intraday', async () => {
      await put('AAPL').expect(201);
      await put('SPY').expect(201);
      await put('CSPX.L').expect(201);

      const { items } = await list();
      const [aapl, spy, cspx] = items as [FavoriteItem, FavoriteItem, FavoriteItem];

      expect(aapl).toMatchObject({
        instrument: { symbol: 'AAPL', name: 'Apple Inc.', type: 'stock', micCode: 'XNGS' },
        label: 'AAPL',
        intraday: true,
        position: 0,
        quote: { symbol: 'AAPL', ...QUOTES.AAPL, updatedAt: '2026-03-09T20:00:00.000Z' },
      });
      expect(aapl.sparkline).toEqual(closes(AAPL_1D));
      expect(aapl.sparkline).toHaveLength(30);
      expect(spy.label).toBe('S&P 500'); // un ETF de índice, como en la portada
      expect(spy.sparkline).toEqual(closes(SPY_1D));
      expect(cspx).toMatchObject({ label: 'CSPX.L', intraday: false, position: 2 });
      expect(cspx.sparkline).toEqual(closes(CSPX_1D));
      expect(cspx.quote).toMatchObject({ symbol: 'CSPX.L', price: QUOTES['CSPX.L'].price });
    });

    it('addedAt es la fecha de alta en ISO 8601', async () => {
      await put('AAPL').expect(201);

      const [item] = (await list()).items;

      expect(new Date(item?.addedAt as string).toISOString()).toBe(item?.addedAt);
      expect(Date.now() - Date.parse(item?.addedAt as string)).toBeLessThan(60_000);
    });

    it('un favorito sin cotización ni velas sale con quote null y sparkline vacío', async () => {
      await put('NODATA').expect(201);

      const [item] = (await list()).items;

      expect(item).toMatchObject({ quote: null, sparkline: [] });
    });

    it('la lista sale por posición, no por símbolo ni por fecha', async () => {
      await put('TSLA').expect(201);
      await put('AAPL').expect(201);
      await put('MSFT').expect(201);

      expect(await symbolsOf()).toEqual(['TSLA', 'AAPL', 'MSFT']);
    });

    it('quoteIntervalSeconds es el que publica el worker en Redis, como número', async () => {
      await redis.set(WORKER_QUOTE_INTERVAL_KEY, '900');

      expect((await list()).quoteIntervalSeconds).toBe(900);
    });

    it.each(['abc', '0', '-5', ''])(
      'si el valor de Redis no es válido (%j), es null',
      async (value) => {
        await redis.set(WORKER_QUOTE_INTERVAL_KEY, value);

        expect((await list()).quoteIntervalSeconds).toBeNull();
      },
    );
  });

  describe('errores al añadir', () => {
    it('404 si el instrumento no existe', async () => {
      const response = await put('NOPE').expect(404);

      expect(response.body).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'No existe el instrumento NOPE',
      });
      expect(await symbolsOf()).toEqual([]);
    });

    it.each(['EUR/USD', 'BTC/USD'])(
      '400 con %s (divisa o cripto): solo acciones y ETF',
      async (symbol) => {
        const response = await put(symbol).expect(400);

        expect(response.body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Solo se pueden añadir acciones y ETF a favoritos',
        });
        expect(await symbolsOf()).toEqual([]);
        expect(events).toEqual([]);
      },
    );

    it('400 si el instrumento está dado de baja', async () => {
      const response = await put('OLDA').expect(400);

      expect((response.body as ApiErrorBody).message).toMatch(/dado de baja/);
      expect(await symbolsOf()).toEqual([]);
    });

    it('400 con un símbolo inválido', async () => {
      await http('put', '/A%24').expect(400);
    });

    it('acepta acciones, ETF de EE.UU. y ETF irlandeses', async () => {
      await put('AAPL').expect(201);
      await put('SPY').expect(201);
      await put('CSPX.L').expect(201);
      await put('VUAA.L').expect(201);
    });
  });

  describe(`límite de ${MAX_FAVORITES} favoritos`, () => {
    it('el favorito 31 da 409 con el mensaje exacto y no entra', async () => {
      for (const symbol of FAVORITE_CANDIDATES.slice(0, MAX_FAVORITES))
        await put(symbol).expect(201);

      const response = await put('AAPL').expect(409);

      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'Has alcanzado el máximo de 30 favoritos',
      });
      expect(await positionsOf()).toEqual(rangeTo(MAX_FAVORITES));
    });

    it('con 30 favoritos, volver a añadir uno que ya está sigue siendo un 200', async () => {
      for (const symbol of FAVORITE_CANDIDATES.slice(0, MAX_FAVORITES))
        await put(symbol).expect(201);

      await put('FV05').expect(200);
    });

    it('al quitar uno vuelve a haber sitio', async () => {
      for (const symbol of FAVORITE_CANDIDATES.slice(0, MAX_FAVORITES))
        await put(symbol).expect(201);
      await put('AAPL').expect(409);

      await remove('FV10').expect(204);

      const added = await put('AAPL').expect(201);
      expect((added.body as FavoriteItem).position).toBe(MAX_FAVORITES - 1);
    });

    it('con 40 peticiones SIMULTÁNEAS hay exactamente 30 favoritos y posiciones 0 a 29 sin huecos', async () => {
      const candidates = FAVORITE_CANDIDATES.slice(0, 40);

      const responses = await Promise.all(candidates.map((symbol) => put(symbol)));

      const statuses = responses.map((response) => response.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(30);
      expect(statuses.filter((status) => status === 409)).toHaveLength(10);
      expect(statuses.every((status) => status === 201 || status === 409)).toBe(true);
      const { items } = await list();
      expect(items).toHaveLength(MAX_FAVORITES);
      const positions = items.map((item) => item.position);
      expect([...positions].sort((a, b) => a - b)).toEqual(rangeTo(MAX_FAVORITES));
      expect(new Set(positions).size).toBe(MAX_FAVORITES);
      // Los que entraron son los que dieron 201.
      const accepted = candidates.filter((_unused, index) => statuses[index] === 201).sort();
      expect(items.map((item) => item.instrument.symbol).sort()).toEqual(accepted);
      // Y nunca hay dos filas con la misma posición en la BD.
      const duplicated = await prisma.$queryRaw<{ position: number }[]>`
        SELECT position FROM favorites GROUP BY position HAVING count(*) > 1`;
      expect(duplicated).toEqual([]);
    });

    it('10 peticiones simultáneas del MISMO símbolo: una crea (201) y nueve 200, sin duplicados', async () => {
      const responses = await Promise.all(Array.from({ length: 10 }, () => put('AAPL')));

      const statuses = responses.map((response) => response.status).sort();
      expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
      expect(await symbolsOf()).toEqual(['AAPL']);
      // Un solo aviso: solo la petición que creó el favorito avisa al worker.
      await waitForEvents(1);
      await sleep(300);
      expect(events).toHaveLength(1);
    });

    it('altas y bajas simultáneas: las posiciones siguen siendo 0..n-1 sin repetir', async () => {
      for (const symbol of FAVORITE_CANDIDATES.slice(0, 10)) await put(symbol).expect(201);

      const operations = [
        ...FAVORITE_CANDIDATES.slice(0, 5).map((symbol) => remove(symbol)),
        ...FAVORITE_CANDIDATES.slice(10, 25).map((symbol) => put(symbol)),
      ];
      const responses = await Promise.all(operations);

      expect(responses.map((response) => response.status).filter((s) => s >= 500)).toEqual([]);
      const positions = await positionsOf();
      expect(positions).toHaveLength(20); // 10 − 5 + 15
      expect(positions).toEqual(rangeTo(20));
    });
  });

  describe('PUT /favorites/order', () => {
    beforeEach(async () => {
      for (const symbol of ['AAPL', 'MSFT', 'SPY']) await put(symbol).expect(201);
    });

    it('una permutación exacta se aplica y la respuesta es la lista nueva (con no-store)', async () => {
      const response = await reorder(['SPY', 'AAPL', 'MSFT']).expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as FavoritesResponse;
      expect(body.items.map((item) => [item.instrument.symbol, item.position])).toEqual([
        ['SPY', 0],
        ['AAPL', 1],
        ['MSFT', 2],
      ]);
      expect(body.max).toBe(30);
      expect(await symbolsOf()).toEqual(['SPY', 'AAPL', 'MSFT']);
    });

    it('los símbolos se normalizan (minúsculas y espacios)', async () => {
      await reorder([' msft ', 'spy', 'AAPL']).expect(200);

      expect(await symbolsOf()).toEqual(['MSFT', 'SPY', 'AAPL']);
    });

    it('400 si FALTA un favorito, diciendo cuál, y el orden no cambia', async () => {
      const response = await reorder(['MSFT', 'AAPL']).expect(400);

      expect((response.body as ApiErrorBody).message).toContain('Faltan: SPY');
      expect(await symbolsOf()).toEqual(['AAPL', 'MSFT', 'SPY']);
    });

    it('400 si SOBRA un símbolo que no es favorito', async () => {
      const response = await reorder(['AAPL', 'MSFT', 'SPY', 'NVDA']).expect(400);

      expect((response.body as ApiErrorBody).message).toContain('No son favoritos: NVDA');
      expect(await symbolsOf()).toEqual(['AAPL', 'MSFT', 'SPY']);
    });

    it('400 si se REPITE un símbolo', async () => {
      const response = await reorder(['AAPL', 'AAPL', 'MSFT', 'SPY']).expect(400);

      expect((response.body as ApiErrorBody).message).toContain('Repetidos: AAPL');
    });

    it('400 si un símbolo repetido tapa a otro que falta (mismo tamaño)', async () => {
      const response = await reorder(['AAPL', 'AAPL', 'SPY']).expect(400);

      const { message } = response.body as ApiErrorBody;
      expect(message).toContain('Faltan: MSFT');
      expect(message).toContain('Repetidos: AAPL');
    });

    it('400 con una lista vacía si hay favoritos', async () => {
      const response = await reorder([]).expect(400);

      expect((response.body as ApiErrorBody).message).toContain('Faltan: AAPL, MSFT, SPY');
    });

    it('400 con un cuerpo mal formado', async () => {
      await http('put', '/order').send({ symbols: 'AAPL' }).expect(400);
      await http('put', '/order').send({}).expect(400);
      await reorder(['AAPL', 'A$']).expect(400);
    });

    it('"order" no se confunde con un símbolo', async () => {
      // Si se leyera como PUT /favorites/:symbol, respondería 404 (no existe el instrumento ORDER).
      await reorder(['AAPL', 'MSFT', 'SPY']).expect(200);
    });
  });

  describe('aviso al worker (Redis pub/sub, canal favorites)', () => {
    it('cada cambio confirmado publica su evento: added, reordered y removed', async () => {
      await put('AAPL').expect(201);
      await put('MSFT').expect(201);
      await reorder(['MSFT', 'AAPL']).expect(200);
      await remove('AAPL').expect(204);

      const received = await waitForEvents(4);

      expect(received.map((event) => [event.action, event.symbol])).toEqual([
        ['added', 'AAPL'],
        ['added', 'MSFT'],
        ['reordered', undefined],
        ['removed', 'AAPL'],
      ]);
      expect(received.every((event) => event.at === NOW.toISOString())).toBe(true);
      expect(received[2]).not.toHaveProperty('symbol');
    });

    it('el mensaje es JSON con la forma de FavoritesEvent', async () => {
      await put('SPY').expect(201);

      await waitForEvents(1);

      expect(events[0]).toEqual({ action: 'added', symbol: 'SPY', at: '2026-04-01T12:00:00.000Z' });
    });

    it('NO se publica si no hubo cambio: alta repetida, baja de algo que no estaba, reorden igual', async () => {
      await put('AAPL').expect(201);
      await put('MSFT').expect(201);
      await waitForEvents(2);
      events.length = 0;

      await put('AAPL').expect(200);
      await remove('NVDA').expect(204);
      await remove('NOPE').expect(204);
      await reorder(['AAPL', 'MSFT']).expect(200);
      await sleep(400);

      expect(events).toEqual([]);
    });

    it('NO se publica si la operación falla (404, 400, 409)', async () => {
      await put('NOPE').expect(404);
      await put('EUR/USD').expect(400);
      await reorder(['AAPL']).expect(400);
      for (const symbol of FAVORITE_CANDIDATES.slice(0, MAX_FAVORITES))
        await put(symbol).expect(201);
      await waitForEvents(MAX_FAVORITES);
      events.length = 0;
      await put('AAPL').expect(409);
      await sleep(400);

      expect(events).toEqual([]);
    });

    it('40 altas simultáneas publican exactamente 30 avisos "added"', async () => {
      await Promise.all(FAVORITE_CANDIDATES.slice(0, 40).map((symbol) => put(symbol)));

      await waitForEvents(MAX_FAVORITES);
      await sleep(400);

      expect(events).toHaveLength(MAX_FAVORITES);
      expect(events.every((event) => event.action === 'added')).toBe(true);
    });
  });
});
