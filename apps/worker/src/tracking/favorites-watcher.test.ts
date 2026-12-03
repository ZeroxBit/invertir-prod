import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  FAVORITES_COALESCE_MS,
  FAVORITES_REFRESH_MS,
  FavoritesWatcher,
  parseFavoritesEvent,
  type FavoritesSubscription,
} from './favorites-watcher';
import type { TrackingChange } from './tracking.service';

type Handlers = Parameters<FavoritesSubscription['start']>[0];

/** Suscripción falsa: guarda los manejadores para poder simular mensajes y reconexiones. */
class FakeSubscription implements FavoritesSubscription {
  handlers: Handlers | undefined;
  started = false;
  stopped = false;

  async start(handlers: Handlers): Promise<void> {
    this.handlers = handlers;
    this.started = true;
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  message(event: Record<string, unknown>): void {
    this.handlers?.onMessage(JSON.stringify(event));
  }
}

const event = (action: string, symbol?: string) => ({
  action,
  ...(symbol ? { symbol } : {}),
  at: '2026-12-01T12:00:00.000Z',
});

function setup(options: { stopping?: () => boolean } = {}) {
  const subscription = new FakeSubscription();
  const recalculate = vi.fn<(reason: string) => Promise<TrackingChange>>(async () => ({
    added: [],
    removed: [],
    intervalsChanged: false,
  }));
  const logger = recordingLogger();
  const watcher = new FavoritesWatcher({
    subscription,
    tracking: { recalculate },
    logger,
    isStopping: options.stopping ?? (() => false),
  });
  return { subscription, recalculate, logger, watcher };
}

describe('FavoritesWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('se suscribe al arrancar', async () => {
    const { subscription, watcher } = setup();

    await watcher.start();

    expect(subscription.started).toBe(true);
    await watcher.stop();
  });

  it('agrupa en un solo recálculo los avisos que llegan en 2 s (varias estrellas seguidas)', async () => {
    const { subscription, recalculate, watcher } = setup();
    await watcher.start();

    subscription.message(event('added', 'AMD'));
    await vi.advanceTimersByTimeAsync(500);
    subscription.message(event('removed', 'AMD'));
    await vi.advanceTimersByTimeAsync(500);
    subscription.message(event('added', 'KO'));
    expect(recalculate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FAVORITES_COALESCE_MS);

    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate.mock.calls[0]?.[0]).toContain('3 avisos');
    await watcher.stop();
  });

  it('avisos separados más de 2 s provocan recálculos distintos', async () => {
    const { subscription, recalculate, watcher } = setup();
    await watcher.start();

    subscription.message(event('added', 'AMD'));
    await vi.advanceTimersByTimeAsync(FAVORITES_COALESCE_MS);
    subscription.message(event('removed', 'AMD'));
    await vi.advanceTimersByTimeAsync(FAVORITES_COALESCE_MS);

    expect(recalculate).toHaveBeenCalledTimes(2);
    expect(recalculate.mock.calls[0]?.[0]).toBe('favorito añadido');
    expect(recalculate.mock.calls[1]?.[0]).toBe('favorito quitado');
    await watcher.stop();
  });

  it('un aviso reordered no cambia los seguidos: no recalcula', async () => {
    const { subscription, recalculate, watcher } = setup();
    await watcher.start();

    subscription.message(event('reordered'));
    await vi.advanceTimersByTimeAsync(5000);

    expect(recalculate).not.toHaveBeenCalled();
    await watcher.stop();
  });

  it('un mensaje con formato no válido se ignora y se avisa', async () => {
    const { subscription, recalculate, logger, watcher } = setup();
    await watcher.start();

    subscription.handlers?.onMessage('esto no es JSON');
    subscription.message({ action: 'explotó', at: 'hoy' });
    await vi.advanceTimersByTimeAsync(5000);

    expect(recalculate).not.toHaveBeenCalled();
    expect(logger.messages.filter((m) => m.level === 'warn')).toHaveLength(2);
    await watcher.stop();
  });

  it('al reconectar con Redis recalcula una vez, por si se perdió un aviso', async () => {
    const { subscription, recalculate, logger, watcher } = setup();
    await watcher.start();

    subscription.handlers?.onReconnect();
    await vi.advanceTimersByTimeAsync(FAVORITES_COALESCE_MS);

    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate).toHaveBeenCalledWith('reconexión');
    expect(logger.text('log')).toContain('restablecida');
    await watcher.stop();
  });

  it('recalcula cada 5 minutos desde la BD aunque no llegue ningún aviso', async () => {
    const { recalculate, watcher } = setup();
    await watcher.start();

    await vi.advanceTimersByTimeAsync(FAVORITES_REFRESH_MS - 1000);
    expect(recalculate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000 + FAVORITES_COALESCE_MS);
    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate).toHaveBeenCalledWith('periódico');

    await vi.advanceTimersByTimeAsync(FAVORITES_REFRESH_MS);
    expect(recalculate).toHaveBeenCalledTimes(2);
    await watcher.stop();
  });

  it('el periodo de respaldo es de 5 minutos y la ventana, de 2 segundos', () => {
    expect(FAVORITES_REFRESH_MS).toBe(300_000);
    expect(FAVORITES_COALESCE_MS).toBe(2000);
  });

  it('un fallo del recálculo se registra y no rompe los siguientes', async () => {
    const { subscription, recalculate, logger, watcher } = setup();
    recalculate.mockRejectedValueOnce(new Error('conexión perdida'));
    await watcher.start();

    subscription.message(event('added', 'AMD'));
    await vi.advanceTimersByTimeAsync(FAVORITES_COALESCE_MS);
    subscription.message(event('added', 'KO'));
    await vi.advanceTimersByTimeAsync(FAVORITES_COALESCE_MS);

    expect(recalculate).toHaveBeenCalledTimes(2);
    expect(logger.text('warn')).toContain('No se pudo recalcular el seguimiento');
    await watcher.stop();
  });

  it('no recalcula mientras se apaga el worker', async () => {
    let stopping = false;
    const { subscription, recalculate, watcher } = setup({ stopping: () => stopping });
    await watcher.start();

    subscription.message(event('added', 'AMD'));
    stopping = true;
    await vi.advanceTimersByTimeAsync(FAVORITES_COALESCE_MS);

    expect(recalculate).not.toHaveBeenCalled();
    await watcher.stop();
  });

  it('al parar cierra la suscripción y cancela lo pendiente', async () => {
    const { subscription, recalculate, watcher } = setup();
    await watcher.start();
    subscription.message(event('added', 'AMD'));

    await watcher.stop();
    await vi.advanceTimersByTimeAsync(FAVORITES_REFRESH_MS * 2);

    expect(subscription.stopped).toBe(true);
    expect(recalculate).not.toHaveBeenCalled();
  });
});

describe('parseFavoritesEvent', () => {
  it('acepta los tres tipos de aviso', () => {
    expect(parseFavoritesEvent(JSON.stringify(event('added', 'AMD')))).toEqual({
      action: 'added',
      symbol: 'AMD',
      at: '2026-12-01T12:00:00.000Z',
    });
    expect(parseFavoritesEvent(JSON.stringify(event('removed', 'AMD')))?.action).toBe('removed');
    expect(parseFavoritesEvent(JSON.stringify(event('reordered')))).toEqual({
      action: 'reordered',
      at: '2026-12-01T12:00:00.000Z',
    });
  });

  it.each([
    'no es JSON',
    'null',
    '"texto"',
    '{"action":"added"}',
    '{"action":"otra","at":"2026-12-01T12:00:00.000Z"}',
    '{"action":"added","symbol":5,"at":"2026-12-01T12:00:00.000Z"}',
  ])('rechaza %s', (raw) => {
    expect(parseFavoritesEvent(raw)).toBeUndefined();
  });
});
