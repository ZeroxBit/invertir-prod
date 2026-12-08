import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { FundamentalsDailyCheck } from './daily-check';
import type { FundamentalsLoader } from './fundamentals-loader';
import { FundamentalsProcessor } from './fundamentals.processor';

function setup() {
  const load = vi.fn(async () => ({
    symbol: 'AAPL',
    status: 'ready' as const,
    annual: 8,
    quarters: 24,
    finnhubItems: 14,
  }));
  const run = vi.fn(async () => ({ checked: 3, reloads: 1, refreshes: 2, failures: 0 }));
  const processor = new FundamentalsProcessor(
    { load } as unknown as FundamentalsLoader,
    { run } as unknown as FundamentalsDailyCheck,
  );
  return { processor, load, run };
}

describe('FundamentalsProcessor', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  it('pasa la carga y el número de intento al cargador', async () => {
    const { processor, load } = setup();

    await processor.process({
      name: 'fundamentals-load',
      data: { symbol: 'AAPL', trigger: 'request' },
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as unknown as Job);

    expect(load).toHaveBeenCalledWith(
      { symbol: 'AAPL', trigger: 'request' },
      { attempt: 2, attempts: 3 },
    );
  });

  it('la comprobación diaria llama a FundamentalsDailyCheck', async () => {
    const { processor, run } = setup();

    const result = await processor.process({
      name: 'fundamentals-daily',
      data: {},
      attemptsMade: 0,
      opts: {},
    } as unknown as Job);

    expect(run).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ checked: 3, reloads: 1, refreshes: 2 });
  });

  it('un job desconocido es un UnrecoverableError', async () => {
    const { processor } = setup();

    await expect(
      processor.process({ name: 'otro', data: {}, attemptsMade: 0, opts: {} } as unknown as Job),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('al apagar espera a que el worker cierre', async () => {
    const { processor } = setup();
    const close = vi.fn(async () => undefined);
    (processor as unknown as { _worker: unknown })._worker = { close };

    await processor.beforeApplicationShutdown();

    expect(close).toHaveBeenCalledOnce();
  });
});
