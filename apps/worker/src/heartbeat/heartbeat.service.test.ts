import { Logger } from '@nestjs/common';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { HeartbeatService, type HeartbeatRedis } from './heartbeat.service';

const NOW = new Date('2026-11-30T16:00:00.000Z');

function setup() {
  const set = vi.fn<HeartbeatRedis['set']>(async () => 'OK');
  const service = new HeartbeatService({ set }, () => NOW);
  return { set, service };
}

describe('HeartbeatService', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('escribe worker:heartbeat con la hora ISO y vida de 120 s', async () => {
    const { set, service } = setup();

    await service.beat();

    expect(set).toHaveBeenCalledWith('worker:heartbeat', '2026-11-30T16:00:00.000Z', 'EX', 120);
  });

  it('un fallo de Redis no lanza', async () => {
    const { set, service } = setup();
    set.mockRejectedValueOnce(new Error('Connection is closed'));

    await expect(service.beat()).resolves.toBeUndefined();
  });

  it('late al arrancar y cada 30 s, y deja de latir al apagar', async () => {
    vi.useFakeTimers();
    const { set, service } = setup();

    await service.onApplicationBootstrap();
    expect(set).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(29_000);
    expect(set).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(set).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(set).toHaveBeenCalledTimes(4);

    service.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(set).toHaveBeenCalledTimes(4);
  });
});
