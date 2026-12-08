import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import type { ChannelSubscription } from '../redis/channel-subscription';
import {
  TRACKING_COALESCE_MS,
  TRACKING_REFRESH_MS,
  TrackingWatcher,
  favoritesChannel,
  parseFavoritesEvent,
  parseTrackingEvent,
  trackingChannel,
} from './tracking-watcher';
import type { TrackingChange } from './tracking.service';

type Handlers = Parameters<ChannelSubscription['start']>[0];

/** Suscripción falsa: guarda los manejadores para poder simular mensajes y reconexiones. */
class FakeSubscription implements ChannelSubscription {
  handlers: Handlers | undefined;
  started = false;
  stopped = false;
  startError: Error | undefined;

  async start(handlers: Handlers): Promise<void> {
    if (this.startError) throw this.startError;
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

const trackingEvent = (reason: string) => ({ reason, at: '2026-12-01T12:00:00.000Z' });

function setup(options: { stopping?: () => boolean } = {}) {
  const subscription = new FakeSubscription();
  const tracking = new FakeSubscription();
  const recalculate = vi.fn<(reason: string) => Promise<TrackingChange>>(async () => ({
    added: [],
    removed: [],
    dailyOnlyAdded: [],
    dailyOnlyRemoved: [],
    historyOnlyAdded: [],
    historyOnlyRemoved: [],
    intervalsChanged: false,
  }));
  const logger = recordingLogger();
  const watcher = new TrackingWatcher({
    channels: [favoritesChannel(subscription), trackingChannel(tracking)],
    tracking: { recalculate },
    logger,
    isStopping: options.stopping ?? (() => false),
  });
  return { subscription, tracking, recalculate, logger, watcher };
}

describe('TrackingWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('se suscribe a los dos canales al arrancar', async () => {
    const { subscription, tracking, watcher } = setup();

    await watcher.start();

    expect(subscription.started).toBe(true);
    expect(tracking.started).toBe(true);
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
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate.mock.calls[0]?.[0]).toContain('3 avisos');
    await watcher.stop();
  });

  it('los avisos de favoritos y de seguimiento comparten la ventana: un solo recálculo', async () => {
    const { subscription, tracking, recalculate, watcher } = setup();
    await watcher.start();

    subscription.message(event('added', 'AMD'));
    await vi.advanceTimersByTimeAsync(700);
    tracking.message(trackingEvent('portfolio'));
    await vi.advanceTimersByTimeAsync(700);
    tracking.message(trackingEvent('alerts'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

    expect(recalculate).toHaveBeenCalledTimes(1);
    const reason = recalculate.mock.calls[0]?.[0] ?? '';
    expect(reason).toContain('favorito añadido');
    expect(reason).toContain('operaciones del portafolio');
    expect(reason).toContain('alertas');
    expect(reason).toContain('3 avisos');
    await watcher.stop();
  });

  it('un aviso del canal tracking recalcula con su motivo', async () => {
    const { tracking, recalculate, watcher } = setup();
    await watcher.start();

    tracking.message(trackingEvent('portfolio'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);
    tracking.message(trackingEvent('alerts'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

    expect(recalculate.mock.calls.map((call) => call[0])).toEqual([
      'operaciones del portafolio',
      'alertas',
    ]);
    await watcher.stop();
  });

  it('avisos separados más de 2 s provocan recálculos distintos', async () => {
    const { subscription, recalculate, watcher } = setup();
    await watcher.start();

    subscription.message(event('added', 'AMD'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);
    subscription.message(event('removed', 'AMD'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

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

  it('un mensaje con formato no válido se ignora y se avisa, con el nombre del canal', async () => {
    const { subscription, tracking, recalculate, logger, watcher } = setup();
    await watcher.start();

    subscription.handlers?.onMessage('esto no es JSON');
    subscription.message({ action: 'explotó', at: 'hoy' });
    tracking.message({ reason: 'otra cosa', at: 'hoy' });
    // Un aviso de favoritos no vale en el canal de seguimiento ni al revés.
    tracking.message(event('added', 'AMD'));
    subscription.message(trackingEvent('alerts'));
    await vi.advanceTimersByTimeAsync(5000);

    expect(recalculate).not.toHaveBeenCalled();
    const warnings = logger.messages.filter((m) => m.level === 'warn').map((m) => m.message);
    expect(warnings).toHaveLength(5);
    expect(warnings.filter((message) => message.includes('de favoritos'))).toHaveLength(3);
    expect(warnings.filter((message) => message.includes('de seguimiento'))).toHaveLength(2);
    await watcher.stop();
  });

  it.each(['favoritos', 'seguimiento'] as const)(
    'al reconectar con Redis (%s) recalcula una vez, por si se perdió un aviso',
    async (which) => {
      const { subscription, tracking, recalculate, logger, watcher } = setup();
      await watcher.start();

      (which === 'favoritos' ? subscription : tracking).handlers?.onReconnect();
      await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

      expect(recalculate).toHaveBeenCalledTimes(1);
      expect(recalculate).toHaveBeenCalledWith('reconexión');
      expect(logger.text('log')).toContain(`Suscripción a ${which} restablecida`);
      await watcher.stop();
    },
  );

  it('si se reconectan los dos canales a la vez, un solo recálculo', async () => {
    const { subscription, tracking, recalculate, watcher } = setup();
    await watcher.start();

    subscription.handlers?.onReconnect();
    tracking.handlers?.onReconnect();
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate.mock.calls[0]?.[0]).toBe('reconexión (2 avisos)');
    await watcher.stop();
  });

  it('recalcula cada 5 minutos desde la BD aunque no llegue ningún aviso', async () => {
    const { recalculate, watcher } = setup();
    await watcher.start();

    await vi.advanceTimersByTimeAsync(TRACKING_REFRESH_MS - 1000);
    expect(recalculate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000 + TRACKING_COALESCE_MS);
    expect(recalculate).toHaveBeenCalledTimes(1);
    expect(recalculate).toHaveBeenCalledWith('periódico');

    await vi.advanceTimersByTimeAsync(TRACKING_REFRESH_MS);
    expect(recalculate).toHaveBeenCalledTimes(2);
    await watcher.stop();
  });

  it('el periodo de respaldo es de 5 minutos y la ventana, de 2 segundos', () => {
    expect(TRACKING_REFRESH_MS).toBe(300_000);
    expect(TRACKING_COALESCE_MS).toBe(2000);
  });

  it('si un canal no se puede suscribir, lanza el error pero el otro y el respaldo siguen', async () => {
    const { subscription, tracking, recalculate, watcher } = setup();
    tracking.startError = new Error('Redis rechazó la suscripción');

    await expect(watcher.start()).rejects.toThrow('Redis rechazó la suscripción');
    expect(subscription.started).toBe(true);
    subscription.message(event('added', 'AMD'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);
    expect(recalculate).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(TRACKING_REFRESH_MS);
    expect(recalculate).toHaveBeenCalledWith('periódico');
    await watcher.stop();
  });

  it('un fallo del recálculo se registra y no rompe los siguientes', async () => {
    const { subscription, recalculate, logger, watcher } = setup();
    recalculate.mockRejectedValueOnce(new Error('conexión perdida'));
    await watcher.start();

    subscription.message(event('added', 'AMD'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);
    subscription.message(event('added', 'KO'));
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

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
    await vi.advanceTimersByTimeAsync(TRACKING_COALESCE_MS);

    expect(recalculate).not.toHaveBeenCalled();
    await watcher.stop();
  });

  it('al parar cierra las dos suscripciones y cancela lo pendiente', async () => {
    const { subscription, tracking, recalculate, watcher } = setup();
    await watcher.start();
    subscription.message(event('added', 'AMD'));
    tracking.message(trackingEvent('alerts'));

    await watcher.stop();
    await vi.advanceTimersByTimeAsync(TRACKING_REFRESH_MS * 2);

    expect(subscription.stopped).toBe(true);
    expect(tracking.stopped).toBe(true);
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

describe('parseTrackingEvent', () => {
  it('acepta los dos motivos', () => {
    expect(parseTrackingEvent(JSON.stringify(trackingEvent('portfolio')))).toEqual({
      reason: 'portfolio',
      at: '2026-12-01T12:00:00.000Z',
    });
    expect(parseTrackingEvent(JSON.stringify(trackingEvent('alerts')))?.reason).toBe('alerts');
  });

  it.each([
    'no es JSON',
    'null',
    '"texto"',
    '{"reason":"alerts"}',
    '{"reason":"otra","at":"2026-12-01T12:00:00.000Z"}',
    '{"reason":"alerts","at":5}',
    '{"action":"added","at":"2026-12-01T12:00:00.000Z"}',
  ])('rechaza %s', (raw) => {
    expect(parseTrackingEvent(raw)).toBeUndefined();
  });
});
