import { Logger } from '@nestjs/common';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { HeartbeatService, type HeartbeatRedis } from './heartbeat.service';

const NOW = new Date('2026-11-30T16:00:00.000Z');

function setup() {
  const set = vi.fn<HeartbeatRedis['set']>(async () => 'OK');
  const tracking = { quoteIntervalSeconds: 900 };
  const service = new HeartbeatService({ set }, () => NOW, tracking);
  return { set, service, tracking };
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

  it('renueva con cada latido el intervalo de cotizaciones vigente (EX 120)', async () => {
    const { set, service, tracking } = setup();

    await service.beat();
    expect(set).toHaveBeenCalledWith('worker:quote-interval-seconds', '900', 'EX', 120);

    // Si el seguimiento adapta el intervalo, el siguiente latido publica el nuevo valor.
    tracking.quoteIntervalSeconds = 2700;
    await service.beat();
    expect(set).toHaveBeenLastCalledWith('worker:quote-interval-seconds', '2700', 'EX', 120);
  });

  it('un fallo de Redis no lanza', async () => {
    const { set, service } = setup();
    set.mockRejectedValueOnce(new Error('Connection is closed'));

    await expect(service.beat()).resolves.toBeUndefined();
  });

  it('late al arrancar y cada 30 s, y deja de latir al apagar', async () => {
    vi.useFakeTimers();
    const { set, service } = setup();

    // Cada latido hace dos SET: worker:heartbeat y worker:quote-interval-seconds.
    const heartbeats = () => set.mock.calls.filter(([key]) => key === 'worker:heartbeat').length;

    await service.onApplicationBootstrap();
    expect(heartbeats()).toBe(1);

    await vi.advanceTimersByTimeAsync(29_000);
    expect(heartbeats()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(heartbeats()).toBe(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(heartbeats()).toBe(4);

    service.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(heartbeats()).toBe(4);
  });
});
