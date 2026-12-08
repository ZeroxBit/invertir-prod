import { Logger } from '@nestjs/common';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { HeartbeatService, type HeartbeatRedis } from './heartbeat.service';

const NOW = new Date('2026-11-30T16:00:00.000Z');

function setup() {
  const set = vi.fn<HeartbeatRedis['set']>(async () => 'OK');
  const del = vi.fn<HeartbeatRedis['del']>(async () => 2);
  const tracking = { quoteIntervalSeconds: 900 };
  const service = new HeartbeatService({ set, del }, () => NOW, tracking);
  return { set, del, service, tracking };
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

    await service.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(heartbeats()).toBe(4);
  });
});

describe('HeartbeatService: apagado ordenado', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('borra worker:heartbeat y worker:quote-interval-seconds', async () => {
    const { del, service } = setup();
    await service.onApplicationBootstrap();

    await service.beforeApplicationShutdown();

    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith('worker:heartbeat', 'worker:quote-interval-seconds');
  });

  it('no escribe nada después de borrar: ni el temporizador ni un beat() tardío', async () => {
    vi.useFakeTimers();
    const { set, del, service } = setup();
    await service.onApplicationBootstrap();
    const writes = set.mock.calls.length;

    await service.beforeApplicationShutdown();
    await service.beat();
    await vi.advanceTimersByTimeAsync(300_000);

    expect(set).toHaveBeenCalledTimes(writes);
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('un latido a medias al apagar termina antes del borrado y no deja claves reescritas después', async () => {
    const { set, del, service } = setup();
    const events: string[] = [];
    let releaseFirst!: () => void;
    set.mockImplementationOnce(async (key) => {
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      events.push(`set ${key}`);
      return 'OK';
    });
    set.mockImplementation(async (key) => {
      events.push(`set ${key}`);
      return 'OK';
    });
    del.mockImplementation(async (...keys) => {
      events.push(`del ${keys.join(',')}`);
      return keys.length;
    });

    const beating = service.beat(); // se queda esperando a Redis
    const shuttingDown = service.beforeApplicationShutdown();
    releaseFirst();
    await Promise.all([beating, shuttingDown]);

    // Primero termina el latido en curso (sin pasar a escribir el intervalo) y solo después se borra.
    expect(events).toEqual([
      'set worker:heartbeat',
      'del worker:heartbeat,worker:quote-interval-seconds',
    ]);
  });

  it('si Redis falla al borrar, el apagado no lanza y lo deja en el log', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { del, service } = setup();
    del.mockRejectedValue(new Error('Connection is closed.'));

    await expect(service.beforeApplicationShutdown()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('No se pudo borrar el latido'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Connection is closed.'));
  });

  it('si Redis no responde al borrar, el apagado no espera más de 1 s', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { del, service } = setup();
    del.mockReturnValue(new Promise(() => undefined)); // nunca responde
    let finished = false;

    const shuttingDown = service.beforeApplicationShutdown().then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await shuttingDown;

    expect(finished).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a tiempo'));
  });

  it('con un latido a medias que Redis no termina, el apagado tampoco espera más de 1 s', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { set, service } = setup();
    set.mockReturnValue(new Promise(() => undefined));
    void service.beat();

    const shuttingDown = service.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(shuttingDown).resolves.toBeUndefined();
  });
});
