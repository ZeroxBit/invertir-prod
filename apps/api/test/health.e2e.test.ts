import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { HealthStatus } from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CLOCK } from '../src/common/clock';
import { MARKET_DATA_KIND_TTL_MS } from '../src/market-data/market-data-kind.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

const CORS_ORIGIN = 'http://localhost:3200';

describe('API (e2e)', () => {
  let app: INestApplication;
  const isHealthy = vi.fn<() => Promise<boolean>>();
  const findSetting = vi.fn<(args: unknown) => Promise<{ value: string } | null>>();
  const redis = createFakeRedis();
  // Reloj controlable: avanzarlo más allá del TTL vacía la caché del tipo de datos entre tests.
  let nowMs = Date.parse('2026-12-07T12:00:00.000Z');

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy, appSetting: { findUnique: findSetting } })
        .overrideProvider(CLOCK)
        .useValue(() => new Date(nowMs)),
      redis,
    ).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: CORS_ORIGIN });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    isHealthy.mockReset();
    nowMs += MARKET_DATA_KIND_TTL_MS + 1;
    findSetting.mockReset().mockResolvedValue({ value: 'real' });
    redis.commands.status = 'ready';
    redis.commands.ping.mockReset().mockResolvedValue('PONG');
    redis.commands.get.mockReset().mockResolvedValue(null);
  });

  describe('GET /health', () => {
    it('responde 200 con status ok si la base de datos está arriba', async () => {
      isHealthy.mockResolvedValue(true);

      const response = await request(app.getHttpServer()).get('/health').expect(200);

      const body = response.body as HealthStatus;
      expect(response.headers['content-type']).toMatch(/application\/json/);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(body).toEqual({
        status: 'ok',
        timestamp: expect.any(String),
        uptimeSeconds: expect.any(Number),
        services: { database: 'up', redis: 'up' },
        marketDataKind: 'real',
        worker: { status: 'down', lastHeartbeat: null },
      });
      expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
      expect(Number.isInteger(body.uptimeSeconds)).toBe(true);
    });

    it('responde 503 con el cuerpo JSON y status degraded si la base de datos está caída', async () => {
      isHealthy.mockResolvedValue(false);

      const response = await request(app.getHttpServer()).get('/health').expect(503);

      expect(response.headers['content-type']).toMatch(/application\/json/);
      expect(response.body).toEqual({
        status: 'degraded',
        timestamp: expect.any(String),
        uptimeSeconds: expect.any(Number),
        services: { database: 'down', redis: 'up' },
        marketDataKind: null,
        worker: { status: 'down', lastHeartbeat: null },
      });
    });

    it('responde 503 y degraded si Redis está caído, y 200 de nuevo cuando vuelve', async () => {
      isHealthy.mockResolvedValue(true);
      redis.commands.status = 'reconnecting';

      const down = await request(app.getHttpServer()).get('/health').expect(503);

      expect(down.body).toEqual({
        status: 'degraded',
        timestamp: expect.any(String),
        uptimeSeconds: expect.any(Number),
        services: { database: 'up', redis: 'down' },
        marketDataKind: 'real',
        worker: { status: 'unknown', lastHeartbeat: null },
      });

      redis.commands.status = 'ready';
      const up = await request(app.getHttpServer()).get('/health').expect(200);

      expect((up.body as HealthStatus).services).toEqual({ database: 'up', redis: 'up' });
    });

    it('responde 503 con los dos servicios caídos', async () => {
      isHealthy.mockResolvedValue(false);
      redis.commands.ping.mockRejectedValue(new Error('Connection is closed.'));

      const response = await request(app.getHttpServer()).get('/health').expect(503);

      expect((response.body as HealthStatus).services).toEqual({ database: 'down', redis: 'down' });
    });

    it.each([
      ['mock', 'mock'],
      ['real', 'real'],
    ])('con %s en app_settings devuelve marketDataKind %s', async (value, expected) => {
      isHealthy.mockResolvedValue(true);
      findSetting.mockResolvedValue({ value });

      const response = await request(app.getHttpServer()).get('/health').expect(200);

      expect((response.body as HealthStatus).marketDataKind).toBe(expected);
      expect(findSetting).toHaveBeenCalledWith({
        where: { key: 'market_data_kind' },
        select: { value: true },
      });
    });

    it('sin valor en app_settings devuelve marketDataKind null (la clave está presente)', async () => {
      isHealthy.mockResolvedValue(true);
      findSetting.mockResolvedValue(null);

      const response = await request(app.getHttpServer()).get('/health').expect(200);

      expect(response.body).toHaveProperty('marketDataKind', null);
    });

    it('con la base de datos caída devuelve marketDataKind null y 503', async () => {
      isHealthy.mockResolvedValue(false);
      findSetting.mockRejectedValue(new Error('connection refused'));

      const response = await request(app.getHttpServer()).get('/health').expect(503);

      expect(response.body).toHaveProperty('marketDataKind', null);
    });

    it('no consulta app_settings en cada petición: recuerda el valor unos segundos', async () => {
      isHealthy.mockResolvedValue(true);
      findSetting.mockResolvedValue({ value: 'mock' });

      await request(app.getHttpServer()).get('/health').expect(200);
      await request(app.getHttpServer()).get('/health').expect(200);
      const third = await request(app.getHttpServer()).get('/health').expect(200);

      expect((third.body as HealthStatus).marketDataKind).toBe('mock');
      expect(findSetting).toHaveBeenCalledTimes(1);
    });

    describe('worker (latido en Redis)', () => {
      const heartbeatAgo = (ms: number) => new Date(nowMs - ms).toISOString();

      it('up con un latido reciente: lo lee de worker:heartbeat y devuelve la fecha', async () => {
        isHealthy.mockResolvedValue(true);
        redis.commands.get.mockResolvedValue(heartbeatAgo(20_000));

        const response = await request(app.getHttpServer()).get('/health').expect(200);

        expect(redis.commands.get).toHaveBeenCalledWith('worker:heartbeat');
        expect((response.body as HealthStatus).worker).toEqual({
          status: 'up',
          lastHeartbeat: heartbeatAgo(20_000),
        });
      });

      it('con el worker apagado (down) /health sigue respondiendo 200 y ok', async () => {
        isHealthy.mockResolvedValue(true);

        const absent = await request(app.getHttpServer()).get('/health').expect(200);
        expect(absent.body).toMatchObject({
          status: 'ok',
          worker: { status: 'down', lastHeartbeat: null },
        });

        redis.commands.get.mockResolvedValue(heartbeatAgo(300_000));
        const old = await request(app.getHttpServer()).get('/health').expect(200);
        expect(old.body).toMatchObject({
          status: 'ok',
          worker: { status: 'down', lastHeartbeat: heartbeatAgo(300_000) },
        });

        redis.commands.get.mockResolvedValue('basura');
        const garbage = await request(app.getHttpServer()).get('/health').expect(200);
        expect(garbage.body).toMatchObject({
          status: 'ok',
          worker: { status: 'down', lastHeartbeat: null },
        });
      });

      it('con Redis caído, unknown (y el 503 es por Redis, no por el worker)', async () => {
        isHealthy.mockResolvedValue(true);
        redis.commands.status = 'reconnecting';

        const response = await request(app.getHttpServer()).get('/health').expect(503);

        expect(response.body).toMatchObject({
          status: 'degraded',
          services: { database: 'up', redis: 'down' },
          worker: { status: 'unknown', lastHeartbeat: null },
        });
        expect(redis.commands.get).not.toHaveBeenCalled();
      });

      it('si leer el latido falla, unknown sin que /health falle', async () => {
        isHealthy.mockResolvedValue(true);
        redis.commands.get.mockRejectedValue(new Error('READONLY'));

        const response = await request(app.getHttpServer()).get('/health').expect(200);

        expect(response.body).toMatchObject({
          status: 'ok',
          worker: { status: 'unknown', lastHeartbeat: null },
        });
      });

      it('no se cachea: cada petición lee el latido y lleva Cache-Control no-store', async () => {
        isHealthy.mockResolvedValue(true);
        redis.commands.get.mockResolvedValue(heartbeatAgo(1_000));
        const first = await request(app.getHttpServer()).get('/health').expect(200);
        redis.commands.get.mockResolvedValue(null);
        const second = await request(app.getHttpServer()).get('/health').expect(200);

        expect(first.headers['cache-control']).toBe('no-store');
        expect(second.headers['cache-control']).toBe('no-store');
        expect((first.body as HealthStatus).worker?.status).toBe('up');
        expect((second.body as HealthStatus).worker?.status).toBe('down');
        expect(redis.commands.get).toHaveBeenCalledTimes(2);
      });
    });

    it('queda fuera del prefijo api/v1', async () => {
      isHealthy.mockResolvedValue(true);

      await request(app.getHttpServer()).get('/api/v1/health').expect(404);
    });
  });

  describe('rutas inexistentes', () => {
    it('responde 404 bajo /api/v1', async () => {
      const response = await request(app.getHttpServer()).get('/api/v1/no-existe').expect(404);

      expect(response.body).toMatchObject({ statusCode: 404 });
    });
  });

  describe('seguridad', () => {
    it('añade las cabeceras de helmet', async () => {
      isHealthy.mockResolvedValue(true);

      const response = await request(app.getHttpServer()).get('/health');

      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['strict-transport-security']).toBeDefined();
    });

    it('permite CORS con credenciales solo para CORS_ORIGIN', async () => {
      isHealthy.mockResolvedValue(true);

      const response = await request(app.getHttpServer()).get('/health').set('Origin', CORS_ORIGIN);

      expect(response.headers['access-control-allow-origin']).toBe(CORS_ORIGIN);
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    });

    it('no concede CORS a otro origen', async () => {
      isHealthy.mockResolvedValue(true);

      const response = await request(app.getHttpServer())
        .get('/health')
        .set('Origin', 'http://evil.example.com');

      expect(response.headers['access-control-allow-origin']).not.toBe('http://evil.example.com');
    });
  });
});
