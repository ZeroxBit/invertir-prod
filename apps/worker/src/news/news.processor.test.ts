import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { NewsFeedsRunner } from './news-feeds';
import type { NewsLoader } from './news-loader';
import { NewsProcessor } from './news.processor';

function setup() {
  const load = vi.fn(async () => ({
    symbol: 'AAPL',
    status: 'ready' as const,
    received: 4,
    inserted: 4,
  }));
  const run = vi.fn(async () => ({ downloads: [], failed: [], fresh: [], deleted: 0 }));
  const processor = new NewsProcessor(
    { load } as unknown as NewsLoader,
    { run } as unknown as NewsFeedsRunner,
  );
  return { processor, load, run };
}

describe('NewsProcessor', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  it('news-load pasa la carga y el número de intento al cargador', async () => {
    const { processor, load, run } = setup();

    await processor.process({
      name: 'news-load',
      data: { symbol: 'AAPL', trigger: 'request' },
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as unknown as Job);

    expect(load).toHaveBeenCalledWith(
      { symbol: 'AAPL', trigger: 'request' },
      { attempt: 2, attempts: 3 },
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('news-feeds llama a la pasada de categorías generales con su intento', async () => {
    const { processor, load, run } = setup();

    await processor.process({
      name: 'news-feeds',
      data: {},
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job);

    expect(run).toHaveBeenCalledExactlyOnceWith({ attempt: 1, attempts: 3 });
    expect(load).not.toHaveBeenCalled();
  });

  it('sin `attempts` en el job se toma un único intento (el último)', async () => {
    const { processor, load } = setup();

    await processor.process({
      name: 'news-load',
      data: { symbol: 'AAPL', trigger: 'recovery' },
      attemptsMade: 0,
      opts: {},
    } as unknown as Job);

    expect(load).toHaveBeenCalledWith(expect.anything(), { attempt: 1, attempts: 1 });
  });

  it('el error del cargador sube a BullMQ para que reintente', async () => {
    const { processor, load } = setup();
    load.mockRejectedValueOnce(new Error('sin red'));

    await expect(
      processor.process({
        name: 'news-load',
        data: { symbol: 'AAPL', trigger: 'request' },
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job),
    ).rejects.toThrow('sin red');
  });

  it('un job desconocido es irrecuperable (no se reintenta)', async () => {
    const { processor } = setup();

    await expect(
      processor.process({ name: 'otro', data: {}, attemptsMade: 0, opts: {} } as unknown as Job),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('los errores de conexión del worker se registran sin lanzar', () => {
    const { processor } = setup();

    expect(() => processor.onError(new Error('ECONNREFUSED'))).not.toThrow();
  });
});
