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
import request from 'supertest';
import { io } from 'socket.io-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';
import { REDIS_COMMANDS, REDIS_SUBSCRIBER } from '../../src/redis/redis.constants';
import { createRedisClient } from '../../src/redis/redis.factory';

/**
 * La API con la base de datos o con Redis CAÍDOS (se apunta a un puerto donde no escucha nadie):
 * debe arrancar, responder `/health` rápido y degradar con elegancia.
 */

const CLOSED_PORT = 1;
const DEAD_DATABASE_URL = `postgresql://invertir:invertir_dev@localhost:${CLOSED_PORT}/invertir_test_api?schema=public`;
const DEAD_REDIS_URL = `redis://localhost:${CLOSED_PORT}/2`;

describe('Resiliencia (integración: servicios caídos)', () => {
  let app: INestApplication | undefined;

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
  });
});
