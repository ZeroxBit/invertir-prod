import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import { FakeFundamentalsQueue, FakeFundamentalsStore } from '../../test/helpers/fundamentals';
import type { ChannelHandlers, ChannelSubscription } from '../redis/channel-subscription';
import { FundamentalsRequestWatcher, parseFundamentalsRequest } from './request-watcher';

const NOW = new Date('2026-12-07T12:00:00Z');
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

const requestMessage = (symbol: string) => ({
  symbol,
  reason: 'missing',
  at: NOW.toISOString(),
});

function setup() {
  const subscription = new FakeSubscription();
  const store = new FakeFundamentalsStore();
  store.now = NOW;
  const queue = new FakeFundamentalsQueue();
  const logger = recordingLogger();
  const watcher = new FundamentalsRequestWatcher({
    subscription,
    store,
    queue,
    logger,
    now: () => NOW,
  });
  return { subscription, store, queue, logger, watcher };
}

/** La API pide la carga: escribe `requested_at` (y `pending` si no había datos). */
function pending(store: FakeFundamentalsStore, symbol: string, secFetchedAt: Date | null = null) {
  store.addInstrument(symbol);
  store.setStatus(symbol, {
    status: secFetchedAt ? 'ready' : 'pending',
    requestedAt: new Date(NOW.getTime() - MINUTE),
    secFetchedAt,
  });
}

describe('FundamentalsRequestWatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cada aviso del canal encola la carga de su símbolo (con la solicitud como motivo)', async () => {
    const { subscription, queue, watcher } = setup();
    await watcher.start();

    subscription.publish(requestMessage('AAPL'));
    subscription.publish(requestMessage('msft'));
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.jobs).toEqual([
      { symbol: 'AAPL', trigger: 'request' },
      { symbol: 'MSFT', trigger: 'request' },
    ]);
    await watcher.stop();
  });

  it('un job por símbolo como mucho a la vez: un aviso repetido no añade otro', async () => {
    const { subscription, queue, watcher } = setup();
    await watcher.start();

    subscription.publish(requestMessage('AAPL'));
    subscription.publish(requestMessage('AAPL'));
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.jobs).toHaveLength(1);
    await watcher.stop();
  });

  it('ignora los avisos con formato no válido y avisa en el log', async () => {
    const { subscription, queue, logger, watcher } = setup();
    await watcher.start();

    subscription.publish('no es json');
    subscription.publish({ symbol: 'AAPL', reason: 'quizá', at: NOW.toISOString() });
    subscription.publish({ symbol: '../etc', reason: 'missing', at: NOW.toISOString() });
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.jobs).toEqual([]);
    expect(logger.messages.filter((m) => m.level === 'warn')).toHaveLength(3);
    await watcher.stop();
  });

  it('al arrancar recoge de la BD las solicitudes pendientes (pendientes tras un reinicio)', async () => {
    const { store, queue, watcher } = setup();
    pending(store, 'AAPL'); // sin datos
    pending(store, 'MSFT', new Date(NOW.getTime() - 3 * MINUTE)); // refresco de datos viejos
    pending(store, 'JPM', new Date(NOW.getTime() + MINUTE)); // ya atendida: sec_fetched_at posterior
    store.addInstrument('NVDA'); // sin solicitud

    await watcher.start();

    expect(queue.symbols).toEqual(['AAPL', 'MSFT']);
    await watcher.stop();
  });

  it('recoge las pendientes al reconectar y cada minuto', async () => {
    const { subscription, store, queue, watcher } = setup();
    await watcher.start();
    expect(queue.jobs).toEqual([]);

    // Se pidió mientras Redis estaba caído: el aviso se perdió, pero la BD lo tiene.
    pending(store, 'AAPL');
    subscription.handlers?.onReconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.symbols).toEqual(['AAPL']);

    // Y otra, sin aviso alguno: la recogida de cada minuto la encuentra.
    pending(store, 'MSFT');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(queue.symbols).toEqual(['AAPL']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(queue.symbols).toEqual(['AAPL', 'MSFT']);
    await watcher.stop();
  });

  it('recupera un loading de más de 10 minutos y no uno reciente', async () => {
    const { store, queue, logger, watcher } = setup();
    store.addInstrument('AAPL');
    store.addInstrument('MSFT');
    store.setStatus('AAPL', { status: 'loading' });
    store.setStatus('MSFT', { status: 'loading' });
    store.statuses.set(store.idOf('AAPL'), {
      ...store.statusOf('AAPL')!,
      updatedAt: new Date(NOW.getTime() - 11 * MINUTE),
    });
    store.statuses.set(store.idOf('MSFT'), {
      ...store.statusOf('MSFT')!,
      updatedAt: new Date(NOW.getTime() - 9 * MINUTE),
    });

    await watcher.start();

    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'recovery' }]);
    expect(logger.text('warn')).toContain('AAPL: llevaba más de 10 minutos cargando');
    await watcher.stop();
  });

  it('un loading atascado que además está pendiente se encola una sola vez, como solicitud', async () => {
    const { store, queue, watcher } = setup();
    pending(store, 'AAPL');
    store.setStatus('AAPL', { status: 'loading' });
    store.statuses.set(store.idOf('AAPL'), {
      ...store.statusOf('AAPL')!,
      updatedAt: new Date(NOW.getTime() - 30 * MINUTE),
    });

    await watcher.start();

    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'request' }]);
    await watcher.stop();
  });

  it('si Redis falla al encolar no lanza: la solicitud queda en la BD y se recoge después', async () => {
    const { subscription, store, queue, logger, watcher } = setup();
    await watcher.start();
    pending(store, 'AAPL');
    queue.failWith = new Error('Redis caído');

    subscription.publish(requestMessage('AAPL'));
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.text('warn')).toContain('no se pudo encolar la carga');

    queue.failWith = undefined;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queue.symbols).toEqual(['AAPL']);
    await watcher.stop();
  });

  it('al parar cierra la suscripción y deja de recoger', async () => {
    const { subscription, store, queue, watcher } = setup();
    await watcher.start();
    await watcher.stop();
    pending(store, 'AAPL');

    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    expect(subscription.stopped).toBe(true);
    expect(queue.jobs).toEqual([]);
  });
});

describe('parseFundamentalsRequest', () => {
  it('acepta una solicitud válida y normaliza el símbolo', () => {
    expect(
      parseFundamentalsRequest(
        JSON.stringify({ symbol: ' brk.b ', reason: 'stale', at: '2026-12-07T12:00:00.000Z' }),
      ),
    ).toEqual({ symbol: 'BRK.B', reason: 'stale', at: '2026-12-07T12:00:00.000Z' });
  });

  it.each([
    'no es JSON',
    'null',
    '{"symbol":"AAPL"}',
    '{"symbol":5,"reason":"missing","at":"x"}',
    '{"symbol":"AAPL","reason":"otra","at":"x"}',
    '{"symbol":"AAPL","reason":"missing"}',
    '{"symbol":"a..b","reason":"missing","at":"x"}',
  ])('rechaza %s', (raw) => {
    expect(parseFundamentalsRequest(raw)).toBeUndefined();
  });
});
