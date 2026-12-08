import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  MAX_WS_SUBSCRIPTIONS,
  QUOTES_CHANNEL,
  WS_EVENTS,
  WS_NAMESPACE,
  quoteCacheKey,
  type HealthStatus,
  type Quote,
  type SubscribePayload,
  type WsErrorPayload,
} from '@invertir/shared';
import { Redis } from 'ioredis';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';
import { testChannel } from './harness';
import { assertTestDatabase } from './seed';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

const CORS_ORIGIN = 'http://localhost:3200';
const EVIL_ORIGIN = 'http://evil.example.com';

/** Tiempo que se espera para dar por sentado que un evento NO va a llegar. */
const QUIET_MS = 400;

const quote = (symbol: string, price: number): Quote => ({
  symbol,
  price,
  change: 1.5,
  changePercent: 0.5,
  volume: 1000,
  previousClose: price - 1.5,
  dayHigh: price + 1,
  dayLow: price - 2,
  updatedAt: '2026-12-01T15:00:00.000Z',
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Cliente de Socket.IO que va guardando las cotizaciones y los errores que recibe. */
interface TestClient {
  socket: Socket;
  quotes: Quote[];
  errors: WsErrorPayload[];
  /** Espera a tener al menos `count` cotizaciones (o falla pasado el tiempo). */
  waitForQuotes(count: number, timeoutMs?: number): Promise<Quote[]>;
}

describe('Tiempo real (integración: API real + Socket.IO + Redis)', () => {
  let app: INestApplication;
  let baseUrl: string;
  /** Conexión propia de los tests para sembrar claves y publicar, como haría el worker. */
  let redis: Redis;
  const clients: TestClient[] = [];

  async function connect(options: { origin?: string } = {}): Promise<TestClient> {
    const socket = io(`${baseUrl}${WS_NAMESPACE}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      ...(options.origin ? { extraHeaders: { Origin: options.origin } } : {}),
    });
    const client: TestClient = {
      socket,
      quotes: [],
      errors: [],
      waitForQuotes: (count, timeoutMs = 3000) =>
        waitUntil(() => client.quotes.length >= count, timeoutMs).then(() => client.quotes),
    };
    socket.on(WS_EVENTS.quote, (received: Quote) => client.quotes.push(received));
    socket.on(WS_EVENTS.error, (received: WsErrorPayload) => client.errors.push(received));
    clients.push(client);

    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return client;
  }

  async function waitUntil(condition: () => boolean, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('Tiempo de espera agotado');
      await sleep(10);
    }
  }

  const subscribe = (client: TestClient, symbols: unknown) =>
    client.socket.emitWithAck(WS_EVENTS.subscribe, { symbols }) as Promise<
      SubscribePayload | WsErrorPayload
    >;
  const unsubscribe = (client: TestClient, symbols: unknown) =>
    client.socket.emitWithAck(WS_EVENTS.unsubscribe, { symbols }) as Promise<
      SubscribePayload | WsErrorPayload
    >;
  const publish = (message: string) => redis.publish(testChannel(QUOTES_CHANNEL), message);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: CORS_ORIGIN });
    await app.listen(0);
    baseUrl = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;

    await assertTestDatabase(app.get(PrismaService));
    redis = new Redis(TEST_REDIS_URL);
    // Solo se vacía el índice 2: el 0 es el de desarrollo y el 1, el del worker.
    expect(redis.options.db).toBe(TEST_REDIS_DB);
    await redis.flushdb();
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
  });

  beforeEach(async () => {
    await redis.flushdb();
  });

  afterEach(() => {
    for (const client of clients.splice(0)) client.socket.disconnect();
  });

  describe('conexión', () => {
    it('se conecta al namespace /realtime en el mismo puerto HTTP de la API', async () => {
      const client = await connect();

      expect(client.socket.connected).toBe(true);
      // `nsp` es privado en los tipos del cliente, pero es el namespace al que está unido.
      expect((client.socket as unknown as { nsp: string }).nsp).toBe(WS_NAMESPACE);
    });

    it('también conecta por polling HTTP (el transporte inicial de Socket.IO en los navegadores)', async () => {
      const socket = io(`${baseUrl}${WS_NAMESPACE}`, {
        transports: ['polling'],
        forceNew: true,
        reconnection: false,
      });

      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      socket.disconnect();
    });

    it('la API HTTP sigue funcionando en el mismo puerto, con Redis y la base de datos arriba', async () => {
      const response = await request(app.getHttpServer()).get('/health').expect(200);

      expect((response.body as HealthStatus).services).toEqual({ database: 'up', redis: 'up' });
    });
  });

  describe('subscribe', () => {
    it('envía al instante el estado inicial de Redis de cada símbolo suscrito', async () => {
      await redis.set(quoteCacheKey('AAPL'), JSON.stringify(quote('AAPL', 190)), 'EX', 60);
      await redis.set(quoteCacheKey('EUR/USD'), JSON.stringify(quote('EUR/USD', 1.08)), 'EX', 60);
      const client = await connect();

      const ack = await subscribe(client, ['AAPL', 'EUR/USD']);

      expect(ack).toEqual({ symbols: ['AAPL', 'EUR/USD'] });
      // Las cotizaciones se emiten ANTES del acuse, por el mismo socket: ya han llegado.
      await client.waitForQuotes(2);
      expect(client.quotes).toEqual([quote('AAPL', 190), quote('EUR/USD', 1.08)]);
      expect(client.errors).toEqual([]);
    });

    it('solo envía el estado inicial de los símbolos que tienen cotización', async () => {
      await redis.set(quoteCacheKey('AAPL'), JSON.stringify(quote('AAPL', 190)), 'EX', 60);
      const client = await connect();

      await subscribe(client, ['AAPL', 'NVDA', 'BTC/USD']);
      await sleep(QUIET_MS);

      expect(client.quotes).toEqual([quote('AAPL', 190)]);
    });

    it('el estado inicial es solo para el cliente que se suscribe', async () => {
      await redis.set(quoteCacheKey('AAPL'), JSON.stringify(quote('AAPL', 190)), 'EX', 60);
      const quiet = await connect();
      await subscribe(quiet, ['MSFT']);
      const subscriber = await connect();

      await subscribe(subscriber, ['AAPL']);
      await sleep(QUIET_MS);

      expect(subscriber.quotes).toEqual([quote('AAPL', 190)]);
      expect(quiet.quotes).toEqual([]);
    });

    it('ignora una cotización inválida guardada en Redis y entrega las demás', async () => {
      await redis.set(quoteCacheKey('AAPL'), '{"symbol":"AAPL"}', 'EX', 60);
      await redis.set(quoteCacheKey('MSFT'), JSON.stringify(quote('MSFT', 400)), 'EX', 60);
      const client = await connect();

      await subscribe(client, ['AAPL', 'MSFT']);

      expect(client.quotes).toEqual([quote('MSFT', 400)]);
    });

    it('normaliza los símbolos: "aapl" se suscribe a AAPL', async () => {
      const client = await connect();

      const ack = await subscribe(client, [' aapl ', 'eur/usd']);
      await publish(JSON.stringify(quote('AAPL', 191)));

      expect(ack).toEqual({ symbols: ['AAPL', 'EUR/USD'] });
      await client.waitForQuotes(1);
      expect(client.quotes).toEqual([quote('AAPL', 191)]);
    });
  });

  describe('cotizaciones nuevas (PUBLISH)', () => {
    it('llegan solo a los clientes suscritos a ese símbolo', async () => {
      const aapl = await connect();
      const msft = await connect();
      const nobody = await connect();
      await subscribe(aapl, ['AAPL', 'EUR/USD']);
      await subscribe(msft, ['MSFT']);

      await publish(JSON.stringify(quote('AAPL', 192)));
      await aapl.waitForQuotes(1);
      await sleep(QUIET_MS);

      expect(aapl.quotes).toEqual([quote('AAPL', 192)]);
      expect(msft.quotes).toEqual([]);
      expect(nobody.quotes).toEqual([]);
    });

    it('varios clientes suscritos al mismo símbolo la reciben todos', async () => {
      const first = await connect();
      const second = await connect();
      await subscribe(first, ['EUR/USD']);
      await subscribe(second, ['EUR/USD', 'BTC/USD']);

      await publish(JSON.stringify(quote('EUR/USD', 1.09)));

      expect(await first.waitForQuotes(1)).toEqual([quote('EUR/USD', 1.09)]);
      expect(await second.waitForQuotes(1)).toEqual([quote('EUR/USD', 1.09)]);
    });

    it('mantiene el orden de varias cotizaciones seguidas', async () => {
      const client = await connect();
      await subscribe(client, ['BTC/USD']);

      for (const price of [91_000, 91_001, 91_002]) {
        await publish(JSON.stringify(quote('BTC/USD', price)));
      }

      const received = await client.waitForQuotes(3);
      expect(received.map((q) => q.price)).toEqual([91_000, 91_001, 91_002]);
    });

    it('descarta los mensajes inválidos sin romper la suscripción y sigue entregando', async () => {
      const client = await connect();
      await subscribe(client, ['AAPL']);

      await publish('esto no es json');
      await publish('{"symbol":"AAPL","price":"caro"}');
      await publish(JSON.stringify({ ...quote('AAPL', 1), symbol: 'no valido' }));
      await publish(JSON.stringify(quote('AAPL', 193)));

      expect(await client.waitForQuotes(1)).toEqual([quote('AAPL', 193)]);
      await sleep(QUIET_MS);
      expect(client.quotes).toHaveLength(1);
    });

    it('no reenvía campos que no son de Quote', async () => {
      const client = await connect();
      await subscribe(client, ['AAPL']);

      await publish(JSON.stringify({ ...quote('AAPL', 194), interno: 'secreto' }));

      const [received] = await client.waitForQuotes(1);
      expect(received).toEqual(quote('AAPL', 194));
      expect(received).not.toHaveProperty('interno');
    });
  });

  describe('unsubscribe', () => {
    it('deja de recibir las cotizaciones de ese símbolo y conserva las demás', async () => {
      const client = await connect();
      await subscribe(client, ['AAPL', 'EUR/USD']);

      const ack = await unsubscribe(client, ['AAPL']);
      await publish(JSON.stringify(quote('AAPL', 195)));
      await publish(JSON.stringify(quote('EUR/USD', 1.1)));

      expect(ack).toEqual({ symbols: ['AAPL'] });
      await client.waitForQuotes(1);
      await sleep(QUIET_MS);
      expect(client.quotes).toEqual([quote('EUR/USD', 1.1)]);
    });

    it('desuscribirse de un símbolo al que no se estaba suscrito no da error', async () => {
      const client = await connect();

      const ack = await unsubscribe(client, ['AAPL']);

      expect(ack).toEqual({ symbols: ['AAPL'] });
      expect(client.errors).toEqual([]);
    });

    it('se puede volver a suscribir después', async () => {
      const client = await connect();
      await subscribe(client, ['AAPL']);
      await unsubscribe(client, ['AAPL']);
      await subscribe(client, ['AAPL']);

      await publish(JSON.stringify(quote('AAPL', 196)));

      expect(await client.waitForQuotes(1)).toEqual([quote('AAPL', 196)]);
    });

    it('al desconectarse el cliente no recibe nada más y la API sigue sirviendo a los demás', async () => {
      const leaving = await connect();
      const staying = await connect();
      await subscribe(leaving, ['AAPL']);
      await subscribe(staying, ['AAPL']);

      leaving.socket.disconnect();
      await publish(JSON.stringify(quote('AAPL', 197)));

      expect(await staying.waitForQuotes(1)).toEqual([quote('AAPL', 197)]);
      expect(leaving.quotes).toEqual([]);
    });
  });

  describe('entradas inválidas', () => {
    it.each([
      ['un símbolo inválido', ['AAPL', 'AA$PL'], /El símbolo número 2 no es válido/],
      ['un símbolo vacío', [''], /El símbolo número 1 no es válido/],
      ['símbolos que no son texto', [1, 2], /El símbolo número 1 no es válido/],
      ['un texto en vez de una lista', 'AAPL', /debe ser una lista de símbolos/],
      [
        'más de 50 símbolos en un mensaje',
        Array.from({ length: 51 }, (_unused, i) => `S${i}`),
        /como máximo 50 símbolos por mensaje/,
      ],
    ])('con %s emite error en español y no se suscribe a nada', async (_name, symbols, message) => {
      const client = await connect();

      const ack = await subscribe(client, symbols);
      await publish(JSON.stringify(quote('AAPL', 198)));
      await sleep(QUIET_MS);

      expect(ack).toEqual({ message: expect.stringMatching(message) });
      expect(client.errors).toEqual([ack]);
      expect(client.quotes).toEqual([]);
    });

    it('un mensaje sin la forma { symbols } emite error', async () => {
      const client = await connect();

      const ack = (await client.socket.emitWithAck(WS_EVENTS.subscribe, 'AAPL')) as WsErrorPayload;

      expect(ack.message).toMatch(/objeto con la forma/);
      expect(client.errors).toEqual([ack]);
    });

    it(`rechaza pasar de ${MAX_WS_SUBSCRIPTIONS} suscripciones por conexión`, async () => {
      const client = await connect();
      const first = Array.from({ length: MAX_WS_SUBSCRIPTIONS }, (_unused, i) => `S${i}`);
      await subscribe(client, first);

      const ack = await subscribe(client, ['UNO-MAS']);
      await publish(JSON.stringify(quote('UNO-MAS', 1)));
      await sleep(QUIET_MS);

      expect(ack).toEqual({ message: expect.stringMatching(/como máximo a 50 símbolos/) });
      expect(client.errors).toEqual([ack]);
      expect(client.quotes).toEqual([]);
    });

    it('corta la conexión si un mensaje es mucho mayor de lo que puede ser un subscribe (16 KB)', async () => {
      const client = await connect();
      const closed = new Promise((resolve) => client.socket.once('disconnect', resolve));

      client.socket.emit(WS_EVENTS.subscribe, { symbols: ['A'.repeat(20_000)] });

      await expect(closed).resolves.toEqual(expect.any(String));
      expect(client.socket.connected).toBe(false);
    });

    it('tras un error la conexión sigue viva y puede suscribirse bien', async () => {
      const client = await connect();
      await subscribe(client, 'mal');

      const ack = await subscribe(client, ['AAPL']);
      await publish(JSON.stringify(quote('AAPL', 199)));

      expect(ack).toEqual({ symbols: ['AAPL'] });
      expect(client.socket.connected).toBe(true);
      expect(await client.waitForQuotes(1)).toEqual([quote('AAPL', 199)]);
    });
  });

  describe('CORS y origen', () => {
    it('conecta con el origen de la web (CORS_ORIGIN)', async () => {
      const client = await connect({ origin: CORS_ORIGIN });

      expect(client.socket.connected).toBe(true);
    });

    it('rechaza la conexión de otro origen', async () => {
      await expect(connect({ origin: EVIL_ORIGIN })).rejects.toBeInstanceOf(Error);
    });

    it('rechaza también el polling HTTP de otro origen (403) y no concede CORS', async () => {
      const response = await request(app.getHttpServer())
        .get('/socket.io/')
        .query({ EIO: 4, transport: 'polling' })
        .set('Origin', EVIL_ORIGIN)
        .expect(403);

      expect(response.headers['access-control-allow-origin']).not.toBe(EVIL_ORIGIN);
    });

    it('el polling del origen permitido recibe las cabeceras CORS solo para ese origen', async () => {
      const response = await request(app.getHttpServer())
        .get('/socket.io/')
        .query({ EIO: 4, transport: 'polling' })
        .set('Origin', CORS_ORIGIN)
        .expect(200);

      expect(response.headers['access-control-allow-origin']).toBe(CORS_ORIGIN);
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    });

    it('un origen rechazado no puede suscribirse ni recibir cotizaciones', async () => {
      const spy = io(`${baseUrl}${WS_NAMESPACE}`, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
        extraHeaders: { Origin: EVIL_ORIGIN },
      });
      const received: Quote[] = [];
      spy.on(WS_EVENTS.quote, (q: Quote) => received.push(q));
      await new Promise((resolve) => spy.once('connect_error', resolve));

      await publish(JSON.stringify(quote('AAPL', 200)));
      await sleep(QUIET_MS);

      expect(spy.connected).toBe(false);
      expect(received).toEqual([]);
      spy.disconnect();
    });
  });
});
