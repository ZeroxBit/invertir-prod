import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { EarningsCalendarRunner } from './earnings-calendar-sync';
import { EarningsCalendarProcessor } from './earnings-calendar.processor';

function setup() {
  const run = vi.fn(async () => ({
    status: 'ready' as const,
    events: 10,
    requests: 9,
    splits: 0,
    truncatedDays: [],
    keptEmpty: [],
    deleted: 0,
  }));
  const processor = new EarningsCalendarProcessor({ run } as unknown as EarningsCalendarRunner);
  return { processor, run };
}

describe('EarningsCalendarProcessor', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  it('earnings-calendar-sync pasa el número de intento a la pasada', async () => {
    const { processor, run } = setup();

    await processor.process({
      name: 'earnings-calendar-sync',
      data: {},
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as unknown as Job);

    expect(run).toHaveBeenCalledExactlyOnceWith({ attempt: 2, attempts: 3 });
  });

  it('sin `attempts` en el job se toma un único intento (el último)', async () => {
    const { processor, run } = setup();

    await processor.process({
      name: 'earnings-calendar-sync',
      data: {},
      attemptsMade: 0,
      opts: {},
    } as unknown as Job);

    expect(run).toHaveBeenCalledWith({ attempt: 1, attempts: 1 });
  });

  it('el error de la pasada sube a BullMQ para que reintente', async () => {
    const { processor, run } = setup();
    run.mockRejectedValueOnce(new Error('sin red'));

    await expect(
      processor.process({
        name: 'earnings-calendar-sync',
        data: {},
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job),
    ).rejects.toThrow('sin red');
  });

  it('un job desconocido es irrecuperable (no se reintenta)', async () => {
    const { processor, run } = setup();

    await expect(
      processor.process({ name: 'otro', data: {}, attemptsMade: 0, opts: {} } as unknown as Job),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(run).not.toHaveBeenCalled();
  });

  it('los errores de conexión del worker se registran sin lanzar', () => {
    const { processor } = setup();

    expect(() => processor.onError(new Error('ECONNREFUSED'))).not.toThrow();
  });
});
