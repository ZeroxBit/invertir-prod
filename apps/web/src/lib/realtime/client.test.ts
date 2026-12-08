import { WS_EVENTS } from '@invertir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RealtimeClient, normalizeSymbols } from './client';
import { FakeSocket, flushMicrotasks, makeNotification, makeQuote } from './test-utils';

let socket: FakeSocket;
let createSocket: ReturnType<typeof vi.fn<() => FakeSocket>>;
let client: RealtimeClient;

/** Abre el socket simulado (el cliente lo crea al conectar) y deja correr los envíos agrupados. */
async function connect(): Promise<void> {
  client.connect();
  socket.receive('connect');
  await flushMicrotasks();
}

beforeEach(() => {
  socket = new FakeSocket();
  createSocket = vi.fn(() => socket);
  client = new RealtimeClient({ createSocket });
});

afterEach(() => {
  client.dispose();
  vi.restoreAllMocks();
});

describe('normalizeSymbols', () => {
  it('normaliza, quita repetidos y descarta los inválidos', () => {
    expect(normalizeSymbols([' aapl ', 'AAPL', 'eur/usd', '', '../x', 'a b'])).toEqual([
      'AAPL',
      'EUR/USD',
      'AB',
    ]);
  });
});

describe('conexión perezosa', () => {
  it('no crea el socket hasta que alguien se suscribe', () => {
    client.createView(['AAPL']);
    client.getStatus();

    expect(createSocket).not.toHaveBeenCalled();
  });

  it('crea un único socket aunque haya varias suscripciones', () => {
    client.acquire(['AAPL']);
    client.acquire(['MSFT']);
    client.subscribeStatus(() => {});

    expect(createSocket).toHaveBeenCalledTimes(1);
  });

  it('queda offline si no se puede crear el socket (sin URL de la API)', () => {
    const noUrl = new RealtimeClient({ createSocket: () => null });

    noUrl.acquire(['AAPL']);

    expect(noUrl.getStatus()).toBe('offline');
  });
});

describe('estado de la conexión', () => {
  it('pasa de connecting a online, offline y de nuevo a online, avisando a los oyentes', async () => {
    const listener = vi.fn();
    client.subscribeStatus(listener);
    expect(client.getStatus()).toBe('connecting');

    socket.receive('connect');
    expect(client.getStatus()).toBe('online');

    socket.receive('disconnect');
    expect(client.getStatus()).toBe('offline');

    socket.receive('connect_error', new Error('websocket error'));
    expect(client.getStatus()).toBe('offline');

    socket.receive('connect');
    expect(client.getStatus()).toBe('online');
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('un primer intento fallido deja el estado en offline', () => {
    client.subscribeStatus(() => {});

    socket.receive('connect_error', new Error('websocket error'));

    expect(client.getStatus()).toBe('offline');
  });
});

describe('suscripciones con conteo de referencias', () => {
  it('suscribe una sola vez un símbolo pedido por varios componentes', async () => {
    client.acquire(['AAPL']);
    client.acquire(['AAPL', 'MSFT']);
    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL', 'MSFT'] }]);
  });

  it('no envía nada hasta que la conexión está abierta y entonces suscribe lo pendiente', async () => {
    client.acquire(['AAPL']);
    await flushMicrotasks();
    expect(socket.sent).toEqual([]);

    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });

  it('cancela la suscripción solo cuando el último componente suelta el símbolo', async () => {
    await connect();
    const releaseA = client.acquire(['AAPL']);
    const releaseB = client.acquire(['AAPL']);
    await flushMicrotasks();
    socket.sent.length = 0;

    releaseA();
    await flushMicrotasks();
    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([]);

    releaseB();
    await flushMicrotasks();
    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });

  it('soltar dos veces la misma referencia no resta de más', async () => {
    await connect();
    const releaseA = client.acquire(['AAPL']);
    client.acquire(['AAPL']);
    await flushMicrotasks();
    socket.sent.length = 0;

    releaseA();
    releaseA();
    await flushMicrotasks();

    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([]);
  });

  it('agrupa los cambios del mismo instante: soltar y volver a pedir no genera tráfico', async () => {
    await connect();
    const release = client.acquire(['AAPL']);
    await flushMicrotasks();
    socket.sent.length = 0;

    release();
    client.acquire(['AAPL']);
    await flushMicrotasks();

    expect(socket.sent).toEqual([]);
  });

  it('solo suscribe los símbolos que faltan', async () => {
    await connect();
    client.acquire(['AAPL']);
    await flushMicrotasks();
    socket.sent.length = 0;

    client.acquire(['AAPL', 'MSFT']);
    await flushMicrotasks();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['MSFT'] }]);
  });

  it('vuelve a suscribir todos los símbolos activos al reconectar', async () => {
    await connect();
    client.acquire(['AAPL', 'EUR/USD']);
    await flushMicrotasks();
    socket.sent.length = 0;

    socket.receive('disconnect');
    await flushMicrotasks();
    expect(socket.sent).toEqual([]);

    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL', 'EUR/USD'] }]);
  });

  it('al reconectar no vuelve a suscribir lo que se soltó mientras estaba caído', async () => {
    await connect();
    const release = client.acquire(['AAPL']);
    client.acquire(['MSFT']);
    await flushMicrotasks();

    socket.receive('disconnect');
    release();
    socket.sent.length = 0;
    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['MSFT'] }]);
  });

  it('no suscribe más de 50 símbolos y suscribe los pendientes cuando se libera un hueco', async () => {
    await connect();
    const symbols = Array.from({ length: 52 }, (_, i) => `S${i}`);
    const releases = symbols.map((symbol) => client.acquire([symbol]));
    await flushMicrotasks();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: symbols.slice(0, 50) }]);

    socket.sent.length = 0;
    releases[0]?.();
    await flushMicrotasks();

    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([{ symbols: ['S0'] }]);
    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['S50'] }]);
  });

  it('avisa y reintenta más tarde si el servidor rechaza la suscripción', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await connect();
    client.acquire(['AAPL']);
    await flushMicrotasks();

    socket.sent[0]?.ack?.({ message: 'Demasiados símbolos' });
    expect(warn).toHaveBeenCalledOnce();

    client.acquire(['MSFT']);
    await flushMicrotasks();
    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([
      { symbols: ['AAPL'] },
      { symbols: ['AAPL', 'MSFT'] },
    ]);
  });

  it('ignora los símbolos inválidos', async () => {
    await connect();
    client.acquire(['../x', 'aapl']);
    await flushMicrotasks();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });
});

describe('cotizaciones', () => {
  it('guarda las cotizaciones recibidas por símbolo', () => {
    client.connect();
    const quote = makeQuote('AAPL');

    socket.receive(WS_EVENTS.quote, quote);

    expect(client.getQuotes()).toEqual({ AAPL: quote });
  });

  it('descarta las cotizaciones más antiguas que la que ya tiene', () => {
    client.connect();
    const newer = makeQuote('AAPL', { price: 110, minutes: 5 });
    socket.receive(WS_EVENTS.quote, newer);

    socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { price: 90, minutes: 1 }));

    expect(client.getQuotes().AAPL).toBe(newer);
  });

  it('acepta una más reciente y no renueva el objeto si llega la misma cotización', () => {
    client.connect();
    socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { price: 100, minutes: 1 }));
    const before = client.getQuotes();

    socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { price: 100, minutes: 1 }));
    expect(client.getQuotes()).toBe(before);

    const latest = makeQuote('AAPL', { price: 105, minutes: 2 });
    socket.receive(WS_EVENTS.quote, latest);
    expect(client.getQuotes().AAPL).toBe(latest);
  });

  it('ignora los mensajes que no son una cotización', () => {
    client.connect();

    socket.receive(WS_EVENTS.quote, null);
    socket.receive(WS_EVENTS.quote, { symbol: 'AAPL' });
    socket.receive(WS_EVENTS.quote, 'hola');

    expect(client.getQuotes()).toEqual({});
  });
});

describe('vistas (createView)', () => {
  it('devuelve solo las cotizaciones de sus símbolos y mantiene el objeto si no cambian', () => {
    const view = client.createView(['aapl', 'EUR/USD']);
    const unsubscribe = view.subscribe(() => {});
    const aapl = makeQuote('AAPL');

    expect(view.symbols).toEqual(['AAPL', 'EUR/USD']);
    expect(view.getSnapshot()).toEqual({});

    socket.receive(WS_EVENTS.quote, aapl);
    socket.receive(WS_EVENTS.quote, makeQuote('MSFT'));
    const snapshot = view.getSnapshot();
    expect(snapshot).toEqual({ AAPL: aapl });

    socket.receive(WS_EVENTS.quote, makeQuote('GOOG'));
    expect(view.getSnapshot()).toBe(snapshot);

    unsubscribe();
  });

  it('avisa a sus oyentes en cada cotización y deja de avisar al desuscribirse', () => {
    const listener = vi.fn();
    const unsubscribe = client.createView(['AAPL']).subscribe(listener);

    socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { minutes: 1 }));
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { minutes: 2 }));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('suscribirse a la vista suscribe los símbolos y desuscribirse los suelta', async () => {
    await connect();
    const unsubscribe = client.createView(['AAPL']).subscribe(() => {});
    await flushMicrotasks();
    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);

    unsubscribe();
    await flushMicrotasks();
    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });
});

describe('avisos de alertas (notification)', () => {
  it('reparte cada aviso recibido a los oyentes sin suscribirse a nada en el servidor', async () => {
    const first = vi.fn();
    const second = vi.fn();
    client.subscribeNotifications(first);
    client.subscribeNotifications(second);
    socket.receive('connect');
    await flushMicrotasks();

    const item = makeNotification(7);
    socket.receive(WS_EVENTS.notification, item);

    expect(first).toHaveBeenCalledExactlyOnceWith(item);
    expect(second).toHaveBeenCalledExactlyOnceWith(item);
    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([]);
  });

  it('abre la conexión al escuchar y comparte el mismo socket con las cotizaciones', () => {
    client.acquire(['AAPL']);
    client.subscribeNotifications(() => {});
    client.subscribeStatus(() => {});

    expect(createSocket).toHaveBeenCalledTimes(1);
  });

  it('deja de avisar al que cancela y descarta lo que no tiene forma de aviso', () => {
    const listener = vi.fn();
    const stop = client.subscribeNotifications(listener);

    socket.receive(WS_EVENTS.notification, { id: 'no' });
    socket.receive(WS_EVENTS.notification, null);
    socket.receive(WS_EVENTS.notification, { ...makeNotification(1), data: { symbol: 'AAPL' } });
    expect(listener).not.toHaveBeenCalled();

    stop();
    socket.receive(WS_EVENTS.notification, makeNotification(2));
    expect(listener).not.toHaveBeenCalled();
  });

  it('un oyente que se cancela a sí mismo mientras se reparte no rompe a los demás', () => {
    const second = vi.fn();
    const stop = client.subscribeNotifications(() => stop());
    client.subscribeNotifications(second);

    socket.receive(WS_EVENTS.notification, makeNotification(3));

    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('dispose', () => {
  it('cierra el socket y olvida las cotizaciones', () => {
    client.connect();
    socket.receive(WS_EVENTS.quote, makeQuote('AAPL'));

    client.dispose();

    expect(socket.disconnected).toBe(true);
    expect(client.getQuotes()).toEqual({});
  });
});
