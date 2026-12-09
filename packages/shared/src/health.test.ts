import { describe, expect, expectTypeOf, it } from 'vitest';

import type { HealthStatus, WorkerHealth } from './health';

const base: HealthStatus = {
  status: 'ok',
  timestamp: '2026-12-09T15:00:00.000Z',
  uptimeSeconds: 12,
  services: { database: 'up', redis: 'up' },
};

describe('HealthStatus.worker', () => {
  it('es opcional: un HealthStatus sin worker sigue siendo válido', () => {
    expect(base.worker).toBeUndefined();
    expectTypeOf<HealthStatus['worker']>().toEqualTypeOf<WorkerHealth | undefined>();
  });

  it('admite los tres estados, con o sin último latido', () => {
    const states: WorkerHealth[] = [
      { status: 'up', lastHeartbeat: '2026-12-09T14:59:55.000Z' },
      { status: 'down', lastHeartbeat: '2026-12-09T14:40:00.000Z' },
      { status: 'down', lastHeartbeat: null },
      { status: 'unknown', lastHeartbeat: null },
    ];
    const bodies: HealthStatus[] = states.map((worker) => ({ ...base, worker }));

    expect(bodies.map((body) => body.worker?.status)).toEqual(['up', 'down', 'down', 'unknown']);
    expectTypeOf<WorkerHealth['status']>().toEqualTypeOf<'up' | 'down' | 'unknown'>();
    expectTypeOf<WorkerHealth['lastHeartbeat']>().toEqualTypeOf<string | null>();
  });

  it('el estado global no depende del worker: con el worker apagado puede seguir en ok', () => {
    const body: HealthStatus = {
      ...base,
      status: 'ok',
      worker: { status: 'down', lastHeartbeat: null },
    };

    expect(body.status).toBe('ok');
    expect(body.services).toEqual({ database: 'up', redis: 'up' });
  });
});
