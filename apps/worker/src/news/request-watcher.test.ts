import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import { FakeNewsQueue, FakeNewsStore, NEWS_NOW } from '../../test/helpers/news';
import type { ChannelHandlers, ChannelSubscription } from '../redis/channel-subscription';
import { NewsRequestWatcher, parseNewsRequest } from './request-watcher';

const MINUTE = 60_000;

class FakeSubscription implements ChannelSubscription {
  handlers: ChannelHandlers | undefined;
  stopped = false;

  async start(handlers: ChannelHandlers): Promise<void> {
    this.handlers = handlers;
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  publish(message: unknown): void {
    this.handlers?.onMessage(typeof message === 'string' ? message : JSON.stringify(message));
  }
}

const requestMessage = (symbol: string) => ({ symbol, at: NEWS_NOW.toISOString() });

function setup(options: { now?: () => Date } = {}) {
  const subscription = new FakeSubscription();
  const store = new FakeNewsStore();
  store.now = NEWS_NOW;
  const queue = new FakeNewsQueue();
  const logger = recordingLogger();
  const watcher = new NewsRequestWatcher({
    subscription,
    store,
    queue,
    logger,
    now: options.now ?? (() => NEWS_NOW),
  });
  return { subscription, store, queue, logger, watcher };
}

/** La API pide la descarga: escribe `requested_at`. */
function pending(store: FakeNewsStore, symbol: string) {
  store.addInstrument(symbol);
  store.setStatus(symbol, {
    status: 'pending',
    requestedAt: new Date(NEWS_NOW.getTime() - MINUTE),
  });
}

describe('NewsRequestWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cada aviso del canal encola la descarga de su símbolo', async () => {
    const { subscription, queue, watcher } = setup();
    await watcher.start();

    subscription.publish(requestMessage('AAPL'));
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'request' }]);
    await watcher.stop();
  });

  it('normaliza el símbolo del aviso (minúsculas y espacios)', async () => {
    const { subscription, queue, watcher } = setup();
    await watcher.start();

    subscription.publish(requestMessage('  aapl '));
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.symbols).toEqual(['AAPL']);
    await watcher.stop();
  });

  it('un aviso repetido no encola dos jobs del mismo símbolo', async () => {
    const { subscription, queue, watcher } = setup();
    await watcher.start();

    subscription.publish(requestMessage('AAPL'));
    subscription.publish(requestMessage('AAPL'));
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.jobs).toHaveLength(1);
    await watcher.stop();
  });

  it('un mensaje basura se ignora con un aviso, sin romper nada', async () => {
    const { subscription, queue, logger, watcher } = setup();
    await watcher.start();

    for (const garbage of [
      'esto no es json',
      '[]',
      'null',
      '"AAPL"',
      JSON.stringify({ symbol: 7, at: 'x' }),
      JSON.stringify({ symbol: 'AAPL' }),
      JSON.stringify({ at: NEWS_NOW.toISOString() }),
      JSON.stringify({ symbol: '', at: 'x' }),
      JSON.stringify({ symbol: 'no es un símbolo!!', at: 'x' }),
    ]) {
      subscription.publish(garbage);
    }
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.jobs).toHaveLength(0);
    expect(logger.messages.filter((item) => item.level === 'warn')).toHaveLength(9);
    await watcher.stop();
  });

  it('si la cola falla, la solicitud queda en la BD y no se pierde ni se rompe el watcher', async () => {
    const { subscription, store, queue, logger, watcher } = setup();
    pending(store, 'AAPL');
    await watcher.start();
    queue.failWith = new Error('Redis caído');

    subscription.publish(requestMessage('AAPL'));
    await vi.advanceTimersByTimeAsync(0);

    expect(logger.text('warn')).toContain('no se pudo encolar la descarga');
    expect(store.statusOf('AAPL')?.requestedAt).not.toBeNull();

    // Vuelve la cola: la recogida de cada minuto encuentra la solicitud.
    queue.failWith = undefined;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(queue.symbols).toEqual(['AAPL']);
    await watcher.stop();
  });

  describe('recogida de pendientes de la BD', () => {
    it('al arrancar recoge las solicitudes pendientes (aviso perdido o worker parado)', async () => {
      const { store, queue, logger, watcher } = setup();
      pending(store, 'AAPL');
      pending(store, 'MSFT');

      await watcher.start();

      expect(queue.jobs).toEqual([
        { symbol: 'AAPL', trigger: 'request' },
        { symbol: 'MSFT', trigger: 'request' },
      ]);
      expect(logger.text('log')).toContain(
        'Solicitudes de noticias recogidas de la BD: AAPL, MSFT',
      );
      await watcher.stop();
    });

    it('no recoge a quien no tiene solicitud pendiente ni a los valores inactivos', async () => {
      const { store, queue, watcher } = setup();
      store.addInstrument('AAPL');
      store.setStatus('AAPL', { status: 'ready', requestedAt: null });
      store.addInstrument('OLD', { isActive: false });
      store.setStatus('OLD', { requestedAt: NEWS_NOW });

      await watcher.start();

      expect(queue.jobs).toHaveLength(0);
      await watcher.stop();
    });

    it('al arrancar sin pendientes no dice nada', async () => {
      const { logger, watcher } = setup();

      await watcher.start();

      expect(logger.messages).toHaveLength(0);
      await watcher.stop();
    });

    it('cada minuto recoge lo que haya aparecido (aviso de Redis perdido)', async () => {
      const { store, queue, watcher } = setup();
      await watcher.start();
      expect(queue.jobs).toHaveLength(0);

      pending(store, 'AAPL');
      await vi.advanceTimersByTimeAsync(MINUTE - 1);
      expect(queue.jobs).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);

      expect(queue.symbols).toEqual(['AAPL']);
      await watcher.stop();
    });

    it('al reconectar Redis recoge las pendientes al momento', async () => {
      const { subscription, store, queue, watcher } = setup();
      await watcher.start();
      pending(store, 'AAPL');

      subscription.handlers?.onReconnect();
      await vi.advanceTimersByTimeAsync(0);

      expect(queue.symbols).toEqual(['AAPL']);
      await watcher.stop();
    });

    it('una pendiente que ya tiene su job no se encola dos veces', async () => {
      const { store, queue, watcher } = setup();
      pending(store, 'AAPL');
      await watcher.start();

      await vi.advanceTimersByTimeAsync(3 * MINUTE);

      expect(queue.jobs).toHaveLength(1);
      await watcher.stop();
    });

    it('un fallo de la BD al recoger se registra y se reintenta al minuto siguiente', async () => {
      const { store, queue, logger, watcher } = setup();
      pending(store, 'AAPL');
      store.failListWith = new Error('connection terminated');

      await watcher.start();
      expect(logger.text('warn')).toContain('No se pudieron recoger las solicitudes de noticias');
      expect(queue.jobs).toHaveLength(0);

      store.failListWith = undefined;
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(queue.symbols).toEqual(['AAPL']);
      await watcher.stop();
    });
  });

  describe('loading atascado', () => {
    function stuck(store: FakeNewsStore, symbol: string, updatedAt: Date) {
      store.addInstrument(symbol);
      store.setStatus(symbol, { status: 'loading', requestedAt: null, updatedAt });
    }

    it('al arrancar se recuperan TODOS, sea cual sea su antigüedad', async () => {
      const { store, queue, logger, watcher } = setup();
      stuck(store, 'AAPL', NEWS_NOW);
      stuck(store, 'MSFT', new Date(NEWS_NOW.getTime() - 20 * MINUTE));

      await watcher.start();

      expect(queue.jobs).toEqual([
        { symbol: 'AAPL', trigger: 'recovery' },
        { symbol: 'MSFT', trigger: 'recovery' },
      ]);
      expect(logger.text('warn')).toContain('AAPL: las noticias estaban cargándose');
      await watcher.stop();
    });

    it('después del arranque, solo los de más de 3 minutos', async () => {
      let now = NEWS_NOW;
      const { store, queue, watcher } = setup({ now: () => now });
      await watcher.start();
      stuck(store, 'AAPL', new Date(NEWS_NOW.getTime() + 30_000));
      stuck(store, 'MSFT', new Date(NEWS_NOW.getTime() - 5 * MINUTE));

      now = new Date(NEWS_NOW.getTime() + MINUTE);
      await vi.advanceTimersByTimeAsync(MINUTE);

      // AAPL lleva 30 s cargando; MSFT, 6 minutos.
      expect(queue.symbols).toEqual(['MSFT']);

      now = new Date(NEWS_NOW.getTime() + 4 * MINUTE);
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(queue.symbols).toEqual(['MSFT', 'AAPL']);
      await watcher.stop();
    });

    it('un loading con solicitud pendiente se encola una sola vez, como solicitud', async () => {
      const { store, queue, watcher } = setup();
      store.addInstrument('AAPL');
      store.setStatus('AAPL', {
        status: 'loading',
        requestedAt: new Date(NEWS_NOW.getTime() - MINUTE),
        updatedAt: new Date(NEWS_NOW.getTime() - 10 * MINUTE),
      });

      await watcher.start();

      expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'request' }]);
      await watcher.stop();
    });
  });

  it('stop cierra la suscripción y para la recogida periódica', async () => {
    const { subscription, store, queue, watcher } = setup();
    await watcher.start();

    await watcher.stop();
    pending(store, 'AAPL');
    await vi.advanceTimersByTimeAsync(5 * MINUTE);

    expect(subscription.stopped).toBe(true);
    expect(queue.jobs).toHaveLength(0);
  });

  it('el error de la suscripción se registra sin tumbar el watcher', async () => {
    const { subscription, logger, watcher } = setup();
    await watcher.start();

    subscription.handlers?.onError(new Error('ECONNREFUSED'));

    expect(logger.text('warn')).toContain('Error en la suscripción a solicitudes de noticias');
    await watcher.stop();
  });
});

describe('parseNewsRequest', () => {
  it('interpreta un aviso válido', () => {
    expect(parseNewsRequest('{"symbol":"AAPL","at":"2026-12-07T12:00:00.000Z"}')).toEqual({
      symbol: 'AAPL',
      at: '2026-12-07T12:00:00.000Z',
    });
  });

  it('acepta símbolos con barra o punto (BTC/USD, CSPX.L)', () => {
    expect(parseNewsRequest('{"symbol":"btc/usd","at":"x"}')?.symbol).toBe('BTC/USD');
    expect(parseNewsRequest('{"symbol":"cspx.l","at":"x"}')?.symbol).toBe('CSPX.L');
  });

  it('devuelve undefined con lo que no es un aviso', () => {
    expect(parseNewsRequest('')).toBeUndefined();
    expect(parseNewsRequest('{')).toBeUndefined();
    expect(parseNewsRequest('{"symbol":"AAPL","at":5}')).toBeUndefined();
  });
});
