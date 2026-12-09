import type { AddressInfo } from 'node:net';

import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  WS_EVENTS,
  WS_NAMESPACE,
  type ApiErrorBody,
  type HealthStatus,
  type SearchResponse,
  type WsErrorPayload,
} from '@invertir/shared';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { io } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';
import { REDIS_COMMANDS, REDIS_SUBSCRIBER } from '../../src/redis/redis.constants';
import { createRedisClient } from '../../src/redis/redis.factory';
import { seedDatabase } from './seed';
import { TEST_DATABASE_URL } from './test-db';

/**
 * La API con la base de datos o con Redis CAÍDOS (se apunta a un puerto donde no escucha nadie):
 * debe arrancar, responder `/health` rápido y degradar con elegancia.
 */

const CLOSED_PORT = 1;
const DEAD_DATABASE_URL = `postgresql://invertir:invertir_dev@localhost:${CLOSED_PORT}/invertir_test_api?schema=public`;
const DEAD_REDIS_URL = `redis://localhost:${CLOSED_PORT}/2`;

describe('Resiliencia (integración: servicios caídos)', () => {
  let app: INestApplication | undefined;
  let seeder: PrismaClient;

  beforeAll(async () => {
    // Datos propios: este archivo no debe depender de lo que dejó otro.
    seeder = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    await seedDatabase(seeder);
  });

  afterAll(async () => {
    await seeder.favorite.deleteMany();
    await seeder.$disconnect();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.restoreAllMocks();
  });

  async function startApi(services: { database: 'up' | 'down'; redis: 'up' | 'down' }) {
    let builder = Test.createTestingModule({ imports: [AppModule] });
    if (services.database === 'down') {
      builder = builder
        .overrideProvider(PrismaService)
        .useValue(new PrismaService({ datasourceUrl: DEAD_DATABASE_URL }));
    }
    if (services.redis === 'down') {
      builder = builder
        .overrideProvider(REDIS_COMMANDS)
        .useValue(createRedisClient(DEAD_REDIS_URL, 'commands'))
        .overrideProvider(REDIS_SUBSCRIBER)
        .useValue(createRedisClient(DEAD_REDIS_URL, 'subscriber'));
    }
    const moduleRef = await builder.compile();
    const started = moduleRef.createNestApplication();
    configureApp(started, { corsOrigin: 'http://localhost:3200' });
    await started.listen(0);
    app = started;
    return started;
  }

  it('con Redis caído la API arranca, /health responde rápido con degraded y la BD sigue sirviendo', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const api = await startApi({ database: 'up', redis: 'down' });

    const started = Date.now();
    const health = await request(api.getHttpServer()).get('/health').expect(503);
    const elapsed = Date.now() - started;

    expect((health.body as HealthStatus).status).toBe('degraded');
    expect((health.body as HealthStatus).services).toEqual({ database: 'up', redis: 'down' });
    // El tipo de datos viene de la base de datos: con Redis caído sigue disponible (aquí, sin valor).
    expect(health.body).toHaveProperty('marketDataKind', null);
    // Sin Redis no se puede leer el latido del worker: se desconoce (no «caído»).
    expect((health.body as HealthStatus).worker).toEqual({
      status: 'unknown',
      lastHeartbeat: null,
    });
    // No espera al límite de 2 s: la conexión caída se detecta al instante.
    expect(elapsed).toBeLessThan(1000);

    const search = await request(api.getHttpServer())
      .get('/api/v1/instruments/search?q=aapl')
      .expect(200);
    expect(search.body as SearchResponse).toEqual({ results: expect.any(Array) });

    // ioredis reintenta varias veces por segundo: el log no debe llenarse de avisos.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const redisWarnings = warn.mock.calls.filter(([message]) =>
      String(message).includes('No se puede usar Redis'),
    );
    expect(redisWarnings.length).toBeLessThanOrEqual(1);
  });

  it('con Redis caído se puede abrir el WebSocket y suscribirse (sin estado inicial)', async () => {
    const api = await startApi({ database: 'up', redis: 'down' });
    const port = (api.getHttpServer().address() as AddressInfo).port;
    const socket = io(`http://localhost:${port}${WS_NAMESPACE}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    const quotes: unknown[] = [];
    const errors: WsErrorPayload[] = [];
    socket.on(WS_EVENTS.quote, (q: unknown) => quotes.push(q));
    socket.on(WS_EVENTS.error, (e: WsErrorPayload) => errors.push(e));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });

    const started = Date.now();
    const ack: unknown = await socket.emitWithAck(WS_EVENTS.subscribe, { symbols: ['AAPL'] });

    expect(ack).toEqual({ symbols: ['AAPL'] });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(quotes).toEqual([]);
    expect(errors).toEqual([]);
    socket.disconnect();
  });

  it('con la base de datos caída las consultas responden 503 y /health, degraded', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const api = await startApi({ database: 'down', redis: 'up' });

    const detail = await request(api.getHttpServer()).get('/api/v1/instruments/AAPL').expect(503);
    const search = await request(api.getHttpServer())
      .get('/api/v1/instruments/search?q=aapl')
      .expect(503);
    const candles = await request(api.getHttpServer())
      .get('/api/v1/instruments/AAPL/candles?interval=1h')
      .expect(503);
    const health = await request(api.getHttpServer()).get('/health').expect(503);

    for (const response of [detail, search, candles]) {
      expect(response.body as ApiErrorBody).toEqual({
        statusCode: 503,
        message: 'La base de datos no está disponible',
        error: 'Service Unavailable',
      });
    }
    expect((health.body as HealthStatus).services).toEqual({ database: 'down', redis: 'up' });
    // Sin base de datos no se puede saber el tipo de datos, y /health no falla por eso.
    expect(health.body).toHaveProperty('marketDataKind', null);
  });

  it('con la base de datos caída los errores de validación siguen siendo 400', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const api = await startApi({ database: 'down', redis: 'up' });

    await request(api.getHttpServer()).get('/api/v1/instruments/A$').expect(400);
    await request(api.getHttpServer()).get('/api/v1/instruments/search').expect(400);
  });

  it('con todo caído la API arranca igual y /health lo cuenta', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const api = await startApi({ database: 'down', redis: 'down' });

    const health = await request(api.getHttpServer()).get('/health').expect(503);

    expect((health.body as HealthStatus).services).toEqual({ database: 'down', redis: 'down' });
    expect(health.body).toHaveProperty('marketDataKind', null);
    expect((health.body as HealthStatus).worker).toEqual({
      status: 'unknown',
      lastHeartbeat: null,
    });
  });

  it('con Redis caído los favoritos funcionan igual: se añade (201), se lista y el intervalo es null', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const api = await startApi({ database: 'up', redis: 'down' });

    const added = await request(api.getHttpServer()).put('/api/v1/favorites/AAPL').expect(201);
    const listed = await request(api.getHttpServer()).get('/api/v1/favorites').expect(200);
    await request(api.getHttpServer())
      .put('/api/v1/favorites/order')
      .send({ symbols: ['AAPL'] })
      .expect(200);
    await request(api.getHttpServer()).delete('/api/v1/favorites/AAPL').expect(204);

    expect((added.body as { instrument: { symbol: string } }).instrument.symbol).toBe('AAPL');
    expect(listed.body).toMatchObject({
      items: [{ instrument: { symbol: 'AAPL' }, position: 0 }],
      max: 30,
      quoteIntervalSeconds: null,
    });
    // El aviso al worker no llegó a publicarse, pero solo hay UN aviso en el log por mucho que se repita.
    const favoritesWarnings = warn.mock.calls.filter(([message]) =>
      String(message).includes('No se pudo avisar al worker'),
    );
    expect(favoritesWarnings).toHaveLength(1);
  });

  it('con la base de datos caída los favoritos responden 503, no 500', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const api = await startApi({ database: 'down', redis: 'up' });

    await request(api.getHttpServer()).get('/api/v1/favorites').expect(503);
    await request(api.getHttpServer()).put('/api/v1/favorites/AAPL').expect(503);
    await request(api.getHttpServer()).delete('/api/v1/favorites/AAPL').expect(503);
    await request(api.getHttpServer())
      .put('/api/v1/favorites/order')
      .send({ symbols: [] })
      .expect(503);
  });

  it('con Redis caído los fundamentales se piden igual: la solicitud queda escrita en la BD (el worker la verá) y la respuesta es 200', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const api = await startApi({ database: 'up', redis: 'down' });
    await seeder.fundamentalsStatus.deleteMany({ where: { instrument: { symbol: 'NVDA' } } });

    const response = await request(api.getHttpServer())
      .get('/api/v1/instruments/NVDA/fundamentals')
      .expect(200);
    const row = await seeder.fundamentalsStatus.findFirst({
      where: { instrument: { symbol: 'NVDA' } },
    });

    expect((response.body as { status: string }).status).toBe('pending');
    expect(row).toMatchObject({ status: 'pending' });
    expect(row?.requestedAt).not.toBeNull();
    expect(
      warn.mock.calls.filter(([message]) => String(message).includes('solicitud de fundamentales')),
    ).toHaveLength(1);

    await seeder.fundamentalsStatus.deleteMany({ where: { instrument: { symbol: 'NVDA' } } });
  });

  it('con Redis caído las noticias se piden igual: la solicitud queda escrita en la BD, la respuesta es 200 y el log lleva un solo aviso', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const api = await startApi({ database: 'up', redis: 'down' });
    await seeder.instrumentNewsStatus.deleteMany({ where: { instrument: { symbol: 'AAPL' } } });

    const first = await request(api.getHttpServer())
      .get('/api/v1/instruments/AAPL/news')
      .expect(200);
    const row = await seeder.instrumentNewsStatus.findFirst({
      where: { instrument: { symbol: 'AAPL' } },
    });
    // Una segunda llamada seguida no repite la solicitud (ni, por tanto, el aviso).
    await request(api.getHttpServer()).get('/api/v1/instruments/AAPL/news').expect(200);

    expect(first.body).toMatchObject({
      symbol: 'AAPL',
      scope: { kind: 'company', symbol: 'AAPL' },
      items: [],
      state: { status: 'pending', refreshing: true },
    });
    expect(row).toMatchObject({ status: 'pending' });
    expect(row?.requestedAt).not.toBeNull();
    expect(
      warn.mock.calls.filter(([message]) => String(message).includes('solicitud de noticias')),
    ).toHaveLength(1);

    await seeder.instrumentNewsStatus.deleteMany({ where: { instrument: { symbol: 'AAPL' } } });
  });

  it('con Redis caído las noticias generales siguen funcionando', async () => {
    const api = await startApi({ database: 'up', redis: 'down' });

    const response = await request(api.getHttpServer()).get('/api/v1/news').expect(200);

    expect(response.body).toMatchObject({ items: [], nextCursor: null });
  });

  it('con la base de datos caída las noticias responden 503, no 500, y la validación sigue dando 400', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const api = await startApi({ database: 'down', redis: 'up' });

    for (const path of ['/api/v1/news', '/api/v1/instruments/AAPL/news']) {
      const response = await request(api.getHttpServer()).get(path).expect(503);
      expect(response.body as ApiErrorBody).toEqual({
        statusCode: 503,
        message: 'La base de datos no está disponible',
        error: 'Service Unavailable',
      });
    }
    await request(api.getHttpServer()).get('/api/v1/news?limit=0').expect(400);
    await request(api.getHttpServer()).get('/api/v1/instruments/A$/news').expect(400);
  });

  it('con la base de datos caída los fundamentales responden 503, no 500', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const api = await startApi({ database: 'down', redis: 'up' });

    for (const path of [
      'fundamentals',
      'financials',
      'ratios/history',
      'earnings',
      'recommendations',
    ]) {
      await request(api.getHttpServer()).get(`/api/v1/instruments/AAPL/${path}`).expect(503);
    }
  });
});
