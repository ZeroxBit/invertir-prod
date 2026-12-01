import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { HealthStatus } from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

const CORS_ORIGIN = 'http://localhost:3200';

describe('API (e2e)', () => {
  let app: INestApplication;
  const isHealthy = vi.fn<() => Promise<boolean>>();
  const redis = createFakeRedis();

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy }),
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
    redis.commands.status = 'ready';
    redis.commands.ping.mockReset().mockResolvedValue('PONG');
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
