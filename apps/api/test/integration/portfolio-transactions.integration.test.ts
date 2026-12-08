import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  TRACKING_CHANNEL,
  type PortfolioTransaction,
  type TrackingEvent,
  type TransactionsResponse,
} from '@invertir/shared';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TEST_TIME_ZONE, testChannel } from './harness';
import { NOW, assertTestDatabase, seedDatabase } from './seed';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Una compra válida; `overrides` cambia lo que haga falta. */
const buy = (overrides: Record<string, unknown> = {}) => ({
  type: 'buy',
  symbol: 'AAPL',
  date: '2026-01-15',
  quantity: '10',
  price: '150.25',
  ...overrides,
});

describe('Operaciones del portafolio (integración: API real + PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  let redis: Redis;
  let subscriber: Redis;
  let events: TrackingEvent[];
  let previousTimeZone: string | undefined;
  /** El reloj de la API: {@link NOW}, salvo en los tests que lo mueven. */
  const clock = { now: NOW };

  const http = (method: 'get' | 'post' | 'put' | 'delete', path = '') =>
    request(baseUrl)[method](`/api/v1/portfolio/transactions${path}`);
  const create = (body: unknown) => http('post').send(body as object);
  const list = async (query = ''): Promise<TransactionsResponse> =>
    (await http('get', query).expect(200)).body as TransactionsResponse;
  const waitForEvents = async (count: number): Promise<TrackingEvent[]> => {
    const deadline = Date.now() + 3000;
    while (events.length < count) {
      if (Date.now() > deadline)
        throw new Error(`Solo llegaron ${events.length} de ${count} avisos`);
      await sleep(10);
    }
    return events;
  };

  beforeAll(async () => {
    // "Hoy" es el de la zona horaria del sistema: se fija para que el test no dependa de la máquina.
    previousTimeZone = process.env['TZ'];
    process.env['TZ'] = TEST_TIME_ZONE;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(() => clock.now)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.listen(0);
    baseUrl = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;

    prisma = app.get(PrismaService);
    await assertTestDatabase(prisma);
    await seedDatabase(prisma);
    // En la semilla CSPX.L cotiza en USD; aquí se vuelve un ETF irlandés de Londres, en peniques.
    await prisma.instrument.update({ where: { symbol: 'CSPX.L' }, data: { currency: 'GBX' } });

    redis = new Redis(TEST_REDIS_URL);
    expect(redis.options.db).toBe(TEST_REDIS_DB); // solo se toca el índice 2
    await redis.flushdb();
    subscriber = new Redis(TEST_REDIS_URL);
    events = [];
    subscriber.on('message', (channel, message) => {
      if (channel !== testChannel(TRACKING_CHANNEL)) return;
      events.push(JSON.parse(message) as TrackingEvent);
    });
    await subscriber.subscribe(testChannel(TRACKING_CHANNEL));
  });

  afterAll(async () => {
    await prisma.transaction.deleteMany();
    await app.close();
    redis.disconnect();
    subscriber.disconnect();
    if (previousTimeZone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = previousTimeZone;
  });

  beforeEach(async () => {
    await prisma.transaction.deleteMany();
    events.length = 0;
  });

  describe('crear', () => {
    it('compra: 201, no-store y la operación con los decimales exactos y sin ceros de relleno', async () => {
      const response = await create(
        buy({ quantity: '0.00000001', price: '150.2500', fee: '1.50', note: '  primera compra  ' }),
      ).expect(201);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        id: expect.any(Number),
        instrument: {
          symbol: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          type: 'stock',
          currency: 'USD',
          micCode: 'XNGS',
        },
        type: 'buy',
        date: '2026-01-15',
        // Nunca notación científica: 0.00000001, no 1e-8.
        quantity: '0.00000001',
        price: '150.25',
        amount: null,
        fee: '1.5',
        splitFrom: null,
        splitTo: null,
        fxRate: null,
        note: 'primera compra',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it('venta, dividendo y split: cada tipo guarda solo sus campos', async () => {
      await create(buy({ quantity: '100' })).expect(201);

      const sell = (
        await create(
          buy({ type: 'sell', date: '2026-02-01', quantity: '4', price: '160', fee: '1' }),
        ).expect(201)
      ).body as PortfolioTransaction;
      const dividend = (
        await create({
          type: 'dividend',
          symbol: 'AAPL',
          date: '2026-02-10',
          amount: '25.5',
          fee: '3.825',
        }).expect(201)
      ).body as PortfolioTransaction;
      const split = (
        await create({
          type: 'split',
          symbol: 'AAPL',
          date: '2026-03-01',
          splitFrom: 1,
          splitTo: 4,
        }).expect(201)
      ).body as PortfolioTransaction;

      expect(sell).toMatchObject({
        type: 'sell',
        quantity: '4',
        price: '160',
        amount: null,
        fee: '1',
      });
      expect(dividend).toMatchObject({
        type: 'dividend',
        quantity: null,
        price: null,
        amount: '25.5',
        fee: '3.825',
      });
      expect(split).toMatchObject({
        type: 'split',
        quantity: null,
        price: null,
        amount: null,
        fee: '0',
        splitFrom: 1,
        splitTo: 4,
      });
    });

    it('guarda el tipo de cambio manual y la fecha tal cual, sin desfase de zona horaria', async () => {
      const created = (
        await create(buy({ symbol: 'CSPX.L', date: '2026-01-01', fxRate: '1.2650000000' })).expect(
          201,
        )
      ).body as PortfolioTransaction;

      expect(created).toMatchObject({ date: '2026-01-01', fxRate: '1.265' });
      const row = await prisma.transaction.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.tradeDate.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    });

    it('acepta los máximos de las columnas (Decimal(24,10) y Decimal(20,8))', async () => {
      const created = (
        await create(
          buy({
            quantity: '99999999999999.9999999999',
            price: '999999999999.99999999',
            fee: '999999999999.99999999',
          }),
        ).expect(201)
      ).body as PortfolioTransaction;

      expect(created).toMatchObject({
        quantity: '99999999999999.9999999999',
        price: '999999999999.99999999',
        fee: '999999999999.99999999',
      });
    });

    it('un precio de 0 es válido (acciones recibidas sin costo)', async () => {
      const created = (await create(buy({ price: '0' })).expect(201)).body as PortfolioTransaction;

      expect(created.price).toBe('0');
    });

    it('con la fecha de hoy del sistema funciona; mañana no', async () => {
      // NOW es 2026-04-01 12:00 UTC (07:00 en UTC-5): hoy es el 1 de abril.
      await create(buy({ date: '2026-04-01' })).expect(201);
      const tomorrow = await create(buy({ date: '2026-04-02' })).expect(400);

      expect((tomorrow.body as { message: string[] }).message).toEqual([
        'date no puede ser futura (hoy es 2026-04-01)',
      ]);
    });

    it.each([
      // 00:30 locales del 1 de abril en UTC-5: en UTC también es 1 de abril, pero con la zona de
      // Ciudad de México (UTC-6) todavía serían las 23:30 del 31 de marzo.
      ['00:30 locales (05:30 UTC)', '2026-04-01T05:30:00.000Z'],
      // 23:30 locales del 1 de abril: en UTC ya es 2 de abril.
      ['23:30 locales (04:30 UTC del día siguiente)', '2026-04-02T04:30:00.000Z'],
    ])(
      'a las %s se acepta la fecha local de hoy y se rechaza la de mañana',
      async (_name, instant) => {
        clock.now = new Date(instant);
        try {
          await create(buy({ date: '2026-04-01' })).expect(201);
          const tomorrow = await create(buy({ date: '2026-04-02' })).expect(400);
          expect((tomorrow.body as { message: string[] }).message).toEqual([
            'date no puede ser futura (hoy es 2026-04-01)',
          ]);
        } finally {
          clock.now = NOW;
        }
      },
    );

    it('un instrumento que no existe es 404; uno que no se puede tener, 400', async () => {
      const missing = await create(buy({ symbol: 'NOPE' })).expect(404);
      const forex = await create(buy({ symbol: 'EUR/USD' })).expect(400);

      expect(missing.body).toMatchObject({ message: 'No existe el instrumento NOPE' });
      expect(forex.body).toMatchObject({
        message: 'Solo se pueden registrar operaciones de acciones, ETF y cripto',
      });
    });

    it('una divisa de cotización no admitida es 400', async () => {
      await prisma.instrument.update({ where: { symbol: 'MSFT' }, data: { currency: 'JPY' } });
      try {
        const response = await create(buy({ symbol: 'MSFT' })).expect(400);

        expect((response.body as { message: string }).message).toContain('MSFT cotiza en JPY');
      } finally {
        await prisma.instrument.update({ where: { symbol: 'MSFT' }, data: { currency: 'USD' } });
      }
    });

    it('ETF irlandés en GBX y cripto se pueden registrar', async () => {
      const etf = (await create(buy({ symbol: 'CSPX.L', price: '60525' })).expect(201))
        .body as PortfolioTransaction;
      const crypto = (
        await create(buy({ symbol: 'BTC/USD', quantity: '0.5', price: '90000' })).expect(201)
      ).body as PortfolioTransaction;

      expect(etf.instrument.currency).toBe('GBX');
      expect(crypto.instrument.type).toBe('crypto');
    });

    it('un cuerpo inválido es 400 con los mensajes en español y no guarda nada', async () => {
      const response = await create({
        type: 'buy',
        symbol: 'AAPL',
        date: '2026-02-30',
        quantity: '1e3',
      }).expect(400);

      expect((response.body as { message: string[] }).message).toEqual([
        'date es obligatorio y debe ser una fecha real con formato AAAA-MM-DD',
        expect.stringContaining('quantity debe ser un texto decimal'),
        expect.stringContaining('price es obligatorio'),
      ]);
      expect(await prisma.transaction.count()).toBe(0);
    });

    it('avisa al worker por Redis (reason portfolio) tras guardar', async () => {
      await create(buy()).expect(201);

      expect(await waitForEvents(1)).toEqual([{ reason: 'portfolio', at: NOW.toISOString() }]);
    });

    it('una petición rechazada no avisa al worker', async () => {
      await create(buy({ quantity: '0' })).expect(400);
      await create(buy({ symbol: 'NOPE' })).expect(404);
      await sleep(300);

      expect(events).toEqual([]);
    });
  });

  describe('listar y paginar', () => {
    it('sin operaciones: lista vacía y sin cursor', async () => {
      expect(await list()).toEqual({ items: [], nextCursor: null });
    });

    it('de la más reciente a la más antigua y, el mismo día, por id descendente', async () => {
      const a = (await create(buy({ date: '2026-01-10' })).expect(201))
        .body as PortfolioTransaction;
      const b = (await create(buy({ date: '2026-03-01' })).expect(201))
        .body as PortfolioTransaction;
      const c = (await create(buy({ date: '2026-01-10', quantity: '2' })).expect(201))
        .body as PortfolioTransaction;

      const { items } = await list();

      expect(items.map((item) => item.id)).toEqual([b.id, c.id, a.id]);
    });

    it('paginación estable con varias operaciones el mismo día: ninguna se repite ni se pierde', async () => {
      const ids: number[] = [];
      for (let i = 0; i < 7; i++) {
        // Cuatro operaciones el mismo día (1 de febrero) y el resto, repartidas.
        const date = i < 4 ? '2026-02-01' : `2026-01-0${i - 3}`;
        ids.push(
          (
            (await create(buy({ date, quantity: String(i + 1) })).expect(201))
              .body as PortfolioTransaction
          ).id,
        );
      }
      const all = (await list('?limit=200')).items.map((item) => item.id);

      const collected: number[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: TransactionsResponse = await list(
          `?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        expect(page.items.length).toBeLessThanOrEqual(2);
        collected.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
        pages++;
      } while (cursor !== null);

      expect(pages).toBe(4);
      expect(collected).toEqual(all);
      expect(new Set(collected).size).toBe(7);
    });

    it('una operación nueva entre dos páginas no repite ni salta las ya vistas', async () => {
      for (let i = 0; i < 5; i++)
        await create(buy({ date: '2026-02-01', quantity: String(i + 1) })).expect(201);
      const first = await list('?limit=2');
      // Entra otra operación del mismo día (con un id mayor, aparecería ANTES de la primera página).
      await create(buy({ date: '2026-02-01', quantity: '99' })).expect(201);

      const second = await list(`?limit=2&cursor=${first.nextCursor}`);

      const seen = [...first.items, ...second.items].map((item) => item.id);
      expect(new Set(seen).size).toBe(4);
      expect(
        second.items.every((item) => !first.items.some((seenItem) => seenItem.id === item.id)),
      ).toBe(true);
    });

    it('filtra por símbolo, tipo y rango de fechas (inclusive)', async () => {
      await create(buy({ date: '2026-01-01' })).expect(201);
      await create(buy({ date: '2026-02-01', symbol: 'MSFT' })).expect(201);
      await create(buy({ date: '2026-03-01', quantity: '100' })).expect(201);
      await create(buy({ type: 'sell', date: '2026-03-15', quantity: '1' })).expect(201);

      const bySymbol = await list('?symbol=aapl');
      const byType = await list('?type=sell');
      const byRange = await list('?from=2026-02-01&to=2026-03-01');

      expect(bySymbol.items.map((item) => item.instrument.symbol)).toEqual([
        'AAPL',
        'AAPL',
        'AAPL',
      ]);
      expect(byType.items.map((item) => item.type)).toEqual(['sell']);
      expect(byRange.items.map((item) => item.date)).toEqual(['2026-03-01', '2026-02-01']);
    });

    it('limit y cursor inválidos son 400', async () => {
      await http('get', '?limit=0').expect(400);
      await http('get', '?limit=201').expect(400);
      const badCursor = await http('get', '?cursor=abc').expect(400);

      expect(badCursor.body).toMatchObject({
        message: 'cursor no es válido: usa el nextCursor de la página anterior',
      });
    });

    it('el cursor de otra clase de lista (un aviso) se rechaza', async () => {
      const foreign = Buffer.from(JSON.stringify({ i: 5 })).toString('base64url');

      await http('get', `?cursor=${foreign}`).expect(400);
    });
  });

  describe('editar', () => {
    it('reemplaza la operación entera, incluido el símbolo, y avisa al worker', async () => {
      const created = (await create(buy({ note: 'x' })).expect(201)).body as PortfolioTransaction;
      events.length = 0;

      const response = await http('put', `/${created.id}`)
        .send(buy({ symbol: 'MSFT', quantity: '3', price: '400', date: '2026-02-02' }))
        .expect(200);

      const updated = response.body as PortfolioTransaction;
      expect(response.headers['cache-control']).toBe('no-store');
      expect(updated).toMatchObject({
        id: created.id,
        instrument: { symbol: 'MSFT' },
        quantity: '3',
        price: '400',
        date: '2026-02-02',
        note: null,
        createdAt: created.createdAt,
      });
      expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(created.updatedAt));
      expect(await waitForEvents(1)).toEqual([{ reason: 'portfolio', at: NOW.toISOString() }]);
    });

    it('cambiar el tipo limpia los campos que ya no tocan (compra a dividendo)', async () => {
      // El dividendo necesita una compra anterior: la primera, del 10 de enero.
      await create(buy({ date: '2026-01-10' })).expect(201);
      const created = (await create(buy({ date: '2026-02-01' })).expect(201))
        .body as PortfolioTransaction;

      const updated = (
        await http('put', `/${created.id}`)
          .send({ type: 'dividend', symbol: 'AAPL', date: '2026-02-01', amount: '12' })
          .expect(200)
      ).body as PortfolioTransaction;

      expect(updated).toMatchObject({
        type: 'dividend',
        quantity: null,
        price: null,
        amount: '12',
      });
    });

    it('una operación que no existe es 404; un id mal escrito, 400', async () => {
      const missing = await http('put', '/9999').send(buy()).expect(404);
      await http('put', '/abc').send(buy()).expect(400);
      await http('put', '/0').send(buy()).expect(400);

      expect(missing.body).toMatchObject({ message: 'No existe la operación 9999' });
    });

    it('un cuerpo inválido es 400 y la operación no cambia', async () => {
      const created = (await create(buy()).expect(201)).body as PortfolioTransaction;

      await http('put', `/${created.id}`)
        .send(buy({ quantity: '-1' }))
        .expect(400);

      const stored = await prisma.transaction.findUniqueOrThrow({ where: { id: created.id } });
      expect(stored.quantity?.toFixed()).toBe('10');
    });
  });

  describe('borrar', () => {
    it('204 sin cuerpo, no-store, y avisa al worker', async () => {
      const created = (await create(buy()).expect(201)).body as PortfolioTransaction;
      events.length = 0;

      const response = await http('delete', `/${created.id}`).expect(204);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.text).toBe('');
      expect(await prisma.transaction.count()).toBe(0);
      expect(await waitForEvents(1)).toEqual([{ reason: 'portfolio', at: NOW.toISOString() }]);
    });

    it('una operación que no existe es 404 y no avisa', async () => {
      await http('delete', '/9999').expect(404);
      await sleep(300);

      expect(events).toEqual([]);
    });
  });

  describe('la BD protege al instrumento', () => {
    it('no se puede borrar un instrumento con operaciones (ON DELETE RESTRICT)', async () => {
      await create(buy({ symbol: 'MSFT' })).expect(201);

      await expect(prisma.instrument.delete({ where: { symbol: 'MSFT' } })).rejects.toThrow();
    });
  });
});
