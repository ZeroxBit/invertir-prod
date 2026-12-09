import type { HealthStatus } from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { WORKER_HEARTBEAT_KEY } from '../../src/health/worker-heartbeat';
import { startTestApi, type TestApi } from './harness';
import { NOW } from './seed';

/** Vida de la clave que le pone el worker (`HEARTBEAT_TTL_SECONDS` de apps/worker/src/constants.ts). */
const WORKER_TTL_SECONDS = 120;

/**
 * Estado del worker en `GET /health` (API real + Redis índice 2). Los tests escriben la clave igual que
 * el worker (`SET worker:heartbeat <ISO> EX 120`); el reloj de la API está fijo en NOW.
 */
describe('GET /health: estado del worker (integración: API real + PostgreSQL + Redis)', () => {
  let api: TestApi;

  const health = async (expectedStatus = 200) => {
    const response = await request(api.baseUrl).get('/health').expect(expectedStatus);
    return { body: response.body as HealthStatus, headers: response.headers };
  };
  /** Escribe el latido como el worker: la hora ISO con una vida de 120 s. */
  const beat = (at: Date = NOW) =>
    api.redis.set(WORKER_HEARTBEAT_KEY, at.toISOString(), 'EX', WORKER_TTL_SECONDS);
  const ago = (ms: number) => new Date(NOW.getTime() - ms);

  beforeAll(async () => {
    api = await startTestApi();
  });

  afterAll(async () => {
    await api.redis.del(WORKER_HEARTBEAT_KEY);
    await api.stop();
  });

  beforeEach(async () => {
    await api.redis.del(WORKER_HEARTBEAT_KEY);
  });

  it('sin la clave, el worker está down (y la API sigue ok)', async () => {
    const { body } = await health();

    expect(body.worker).toEqual({ status: 'down', lastHeartbeat: null });
    expect(body.status).toBe('ok');
    expect(body.services).toEqual({ database: 'up', redis: 'up' });
  });

  it('con un latido escrito como el worker, up con la fecha; al borrarlo, down', async () => {
    await beat(ago(15_000));

    const up = await health();
    expect(up.body.worker).toEqual({ status: 'up', lastHeartbeat: ago(15_000).toISOString() });
    expect(up.body.status).toBe('ok');

    // El worker borra la clave en un apagado ordenado.
    await api.redis.del(WORKER_HEARTBEAT_KEY);

    const down = await health();
    expect(down.body.worker).toEqual({ status: 'down', lastHeartbeat: null });
    expect(down.body.status).toBe('ok');
  });

  it('el latido de ahora mismo es up y uno de hace 120 s todavía lo es', async () => {
    await beat(NOW);
    expect((await health()).body.worker).toEqual({
      status: 'up',
      lastHeartbeat: NOW.toISOString(),
    });

    await beat(ago(WORKER_TTL_SECONDS * 1000));
    expect((await health()).body.worker?.status).toBe('up');
  });

  it('un latido de hace más de 120 s es down, con la fecha leída (la clave sigue ahí)', async () => {
    await beat(ago(121_000));

    const { body } = await health();

    expect(body.worker).toEqual({ status: 'down', lastHeartbeat: ago(121_000).toISOString() });
    expect(body.status).toBe('ok');
  });

  it('un valor que no es una fecha es down y sin fecha', async () => {
    for (const value of ['basura', '', '5', '2026-02-31T12:00:00.000Z', '{"at":1}']) {
      await api.redis.set(WORKER_HEARTBEAT_KEY, value);

      const { body } = await health();

      expect(body.worker, JSON.stringify(value)).toEqual({ status: 'down', lastHeartbeat: null });
      expect(body.status).toBe('ok');
    }
  });

  it('la clave caduca sola a los 120 s: el TTL que escribe el worker es el de la lectura', async () => {
    await beat(NOW);

    const ttl = await api.redis.ttl(WORKER_HEARTBEAT_KEY);

    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(WORKER_TTL_SECONDS);
  });

  it('no se cachea: cada petición lee la clave de nuevo, con Cache-Control no-store', async () => {
    const first = await health();
    await beat(ago(1_000));
    const second = await health();
    await api.redis.del(WORKER_HEARTBEAT_KEY);
    const third = await health();

    expect([first, second, third].map(({ body }) => body.worker?.status)).toEqual([
      'down',
      'up',
      'down',
    ]);
    for (const { headers } of [first, second, third]) {
      expect(headers['cache-control']).toBe('no-store');
    }
  });

  it('responde rápido (la lectura del latido no suma espera)', async () => {
    await beat(NOW);

    const started = Date.now();
    await health();

    expect(Date.now() - started).toBeLessThan(1000);
  });
});
