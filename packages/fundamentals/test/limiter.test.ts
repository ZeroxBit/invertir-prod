import { describe, expect, it } from 'vitest';

import { RequestLimiter } from '../src';
import { createFakeClock } from './helpers';

describe('RequestLimiter', () => {
  it('no espera mientras no se alcanza ningún límite', async () => {
    const clock = createFakeClock('2026-12-07T10:00:00Z');
    const limiter = new RequestLimiter({ now: clock.now, sleep: clock.sleep });
    for (let i = 0; i < 5; i++) await limiter.acquire();
    expect(clock.sleeps).toEqual([]);
  });

  it('separa las peticiones por el intervalo mínimo', async () => {
    const clock = createFakeClock('2026-12-07T10:00:00Z');
    const limiter = new RequestLimiter({ minIntervalMs: 200, now: clock.now, sleep: clock.sleep });
    const start = clock.now();
    const granted: number[] = [];
    for (let i = 0; i < 4; i++) {
      await limiter.acquire();
      granted.push(clock.now() - start);
    }
    expect(granted).toEqual([0, 200, 400, 600]);
  });

  it('usa una ventana deslizante, no un minuto de reloj', async () => {
    const clock = createFakeClock('2026-12-07T10:00:45Z');
    const limiter = new RequestLimiter({
      maxRequests: 3,
      windowMs: 60_000,
      now: clock.now,
      sleep: clock.sleep,
    });
    const start = clock.now();
    const granted: number[] = [];
    for (let i = 0; i < 5; i++) {
      await limiter.acquire();
      granted.push(clock.now() - start);
      clock.advance(1_000);
    }
    // Las 3 primeras salen de inmediato (en los segundos 0, 1 y 2); la cuarta espera a que salga de
    // la ventana la primera (a los 60 s) y la quinta, ya en el segundo 61, a la segunda (la del
    // segundo 1): sale de la ventana justo entonces.
    expect(granted).toEqual([0, 1_000, 2_000, 60_000, 61_000]);
  });

  it('atiende las peticiones en orden de llegada', async () => {
    const clock = createFakeClock('2026-12-07T10:00:00Z');
    const limiter = new RequestLimiter({ minIntervalMs: 100, now: clock.now, sleep: clock.sleep });
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        limiter.acquire().then(() => {
          order.push(n);
        }),
      ),
    );
    expect(order).toEqual([1, 2, 3, 4]);
    expect(clock.sleeps).toEqual([100, 100, 100]);
  });

  it('rechaza límites inválidos', () => {
    expect(() => new RequestLimiter({ maxRequests: 0 })).toThrow(RangeError);
    expect(() => new RequestLimiter({ maxRequests: 1.5 })).toThrow(RangeError);
    expect(() => new RequestLimiter({ windowMs: 0 })).toThrow(RangeError);
    expect(() => new RequestLimiter({ minIntervalMs: -1 })).toThrow(RangeError);
  });
});
