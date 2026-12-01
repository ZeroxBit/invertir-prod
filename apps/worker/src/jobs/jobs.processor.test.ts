import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { JobsProcessor } from './jobs.processor';
import type { JobRunner } from './job-runner';
import { StopSignal } from './stop-signal';

describe('JobsProcessor', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  it('pasa el job y el número de intento al runner', async () => {
    const run = vi.fn(async () => ({ symbols: 1, rows: 1, failures: 0 }));
    const processor = new JobsProcessor({ run } as unknown as JobRunner, new StopSignal());

    await processor.process({
      name: 'daily-sync',
      data: { scope: 'irish' },
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as unknown as Job);

    expect(run).toHaveBeenCalledWith('daily-sync', { scope: 'irish' }, { attempt: 2, attempts: 3 });
  });

  it('al apagar avisa a los handlers y espera a que el worker cierre', async () => {
    const stop = new StopSignal();
    const processor = new JobsProcessor({} as JobRunner, stop);
    const order: string[] = [];
    const close = vi.fn(async () => {
      order.push(`close (parada solicitada: ${stop.requested})`);
    });
    (processor as unknown as { _worker: unknown })._worker = { close };

    await processor.beforeApplicationShutdown();

    expect(stop.requested).toBe(true);
    expect(order).toEqual(['close (parada solicitada: true)']);
  });
});
