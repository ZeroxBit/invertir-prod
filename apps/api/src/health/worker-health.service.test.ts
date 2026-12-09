import { afterEach, describe, expect, it, vi } from 'vitest';

import { WORKER_HEARTBEAT_KEY, WORKER_HEARTBEAT_READ_TIMEOUT_MS } from './worker-heartbeat';
import { WorkerHealthService, type WorkerHeartbeatRedis } from './worker-health.service';

const NOW = new Date('2026-12-09T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

function createService(
  get: () => Promise<string | null>,
  status = 'ready',
): {
  service: WorkerHealthService;
  redis: WorkerHeartbeatRedis & { get: ReturnType<typeof vi.fn> };
} {
  const redis = { status, get: vi.fn(get) };
  return { service: new WorkerHealthService(redis, () => NOW), redis };
}

describe('WorkerHealthService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lee worker:heartbeat', async () => {
    const { service, redis } = createService(() => Promise.resolve(null));

    await service.read();

    expect(redis.get).toHaveBeenCalledTimes(1);
    expect(redis.get).toHaveBeenCalledWith(WORKER_HEARTBEAT_KEY);
  });

  it('up: un latido de hace 10 s', async () => {
    const { service } = createService(() => Promise.resolve(ago(10_000)));

    expect(await service.read()).toEqual({ status: 'up', lastHeartbeat: ago(10_000) });
  });

  it('down sin la clave', async () => {
    const { service } = createService(() => Promise.resolve(null));

    expect(await service.read()).toEqual({ status: 'down', lastHeartbeat: null });
  });

  it('down con un latido de hace más de 120 s: conserva la fecha', async () => {
    const { service } = createService(() => Promise.resolve(ago(121_000)));

    expect(await service.read()).toEqual({ status: 'down', lastHeartbeat: ago(121_000) });
  });

  it('down con un valor basura: sin fecha', async () => {
    const { service } = createService(() => Promise.resolve('esto no es una fecha'));

    expect(await service.read()).toEqual({ status: 'down', lastHeartbeat: null });
  });

  it('usa la hora del reloj de la API, no la del sistema', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'));
    const { service } = createService(() => Promise.resolve(ago(10_000)));

    expect((await service.read()).status).toBe('up');
  });

  describe('unknown', () => {
    it('si Redis da un error', async () => {
      const { service } = createService(() => Promise.reject(new Error('Connection is closed.')));

      expect(await service.read()).toEqual({ status: 'unknown', lastHeartbeat: null });
    });

    it('si la lectura lanza al instante', async () => {
      const { service } = createService(() => {
        throw new Error('boom');
      });

      expect(await service.read()).toEqual({ status: 'unknown', lastHeartbeat: null });
    });

    it('si Redis no responde en 2 s: devuelve unknown a los 2 s, no antes ni después', async () => {
      vi.useFakeTimers();
      const { service } = createService(() => new Promise(() => undefined));

      let settled = false;
      const read = service.read().then((result) => {
        settled = true;
        return result;
      });
      await vi.advanceTimersByTimeAsync(WORKER_HEARTBEAT_READ_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);

      expect(await read).toEqual({ status: 'unknown', lastHeartbeat: null });
      expect(WORKER_HEARTBEAT_READ_TIMEOUT_MS).toBe(2000);
    });

    it('si responde justo antes del límite, vale la respuesta', async () => {
      vi.useFakeTimers();
      const { service } = createService(
        () => new Promise((resolve) => setTimeout(() => resolve(ago(5_000)), 1900)),
      );

      const read = service.read();
      await vi.advanceTimersByTimeAsync(1900);

      expect(await read).toEqual({ status: 'up', lastHeartbeat: ago(5_000) });
    });

    it('si la lectura rechaza después del límite, no queda un rechazo sin gestionar', async () => {
      vi.useFakeTimers();
      let rejectLate: (error: Error) => void = () => undefined;
      const { service } = createService(
        () =>
          new Promise((_resolve, reject) => {
            rejectLate = reject;
          }),
      );
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const read = service.read();
        await vi.advanceTimersByTimeAsync(WORKER_HEARTBEAT_READ_TIMEOUT_MS);
        expect((await read).status).toBe('unknown');
        rejectLate(new Error('tarde'));
        await vi.advanceTimersByTimeAsync(10);
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it.each(['connecting', 'reconnecting', 'end', 'close'])(
      'con la conexión en %s responde unknown al instante, sin consultar',
      async (status) => {
        const { service, redis } = createService(() => Promise.resolve(ago(1_000)), status);

        expect(await service.read()).toEqual({ status: 'unknown', lastHeartbeat: null });
        expect(redis.get).not.toHaveBeenCalled();
      },
    );
  });
});
