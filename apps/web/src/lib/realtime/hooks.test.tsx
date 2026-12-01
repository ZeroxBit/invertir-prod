// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RealtimeClient, setRealtimeClient } from './client';
import { useLiveQuote, useLiveQuotes, useRealtimeStatus } from './hooks';
import { FakeSocket, flushMicrotasks, makeQuote } from './test-utils';

let socket: FakeSocket;

/** Deja correr el envío agrupado de suscripciones dentro de `act`. */
const settle = () => act(flushMicrotasks);

/** Simula la conexión del socket (el cliente ya lo creó al primer uso). */
const connect = () =>
  act(async () => {
    socket.receive('connect');
    await flushMicrotasks();
  });

const emitQuote = (quote: ReturnType<typeof makeQuote>) =>
  act(() => {
    socket.receive(WS_EVENTS.quote, quote);
  });

beforeEach(() => {
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

describe('useLiveQuotes', () => {
  it('devuelve {} al principio y las cotizaciones de sus símbolos cuando llegan', async () => {
    const { result } = renderHook(() => useLiveQuotes(['AAPL', 'eur/usd']));
    await connect();
    expect(result.current).toEqual({});

    const aapl = makeQuote('AAPL');
    const eur = makeQuote('EUR/USD', { price: 1.08 });
    await emitQuote(aapl);
    await emitQuote(eur);
    await emitQuote(makeQuote('MSFT'));

    expect(result.current).toEqual({ AAPL: aapl, 'EUR/USD': eur });
  });

  it('suscribe una sola vez aunque varios componentes pidan el mismo símbolo', async () => {
    const first = renderHook(() => useLiveQuotes(['AAPL']));
    const second = renderHook(() => useLiveQuotes(['AAPL']));
    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);

    const quote = makeQuote('AAPL');
    await emitQuote(quote);
    expect(first.result.current.AAPL).toBe(quote);
    expect(second.result.current.AAPL).toBe(quote);
  });

  it('cancela la suscripción cuando se desmonta el último componente que la pide', async () => {
    const first = renderHook(() => useLiveQuotes(['AAPL']));
    const second = renderHook(() => useLiveQuotes(['AAPL']));
    await connect();
    socket.sent.length = 0;

    first.unmount();
    await settle();
    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([]);

    second.unmount();
    await settle();
    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });

  it('con React Strict Mode (doble montaje) no suscribe ni cancela de más', async () => {
    renderHook(() => useLiveQuotes(['AAPL']), { wrapper: StrictMode });
    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);
    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([]);
  });

  it('vuelve a suscribir al reconectar', async () => {
    renderHook(() => useLiveQuotes(['AAPL']));
    await connect();
    socket.sent.length = 0;

    act(() => socket.receive('disconnect'));
    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });

  it('cambia de suscripción cuando cambian los símbolos', async () => {
    const { rerender } = renderHook(({ symbols }) => useLiveQuotes(symbols), {
      initialProps: { symbols: ['AAPL'] },
    });
    await connect();
    socket.sent.length = 0;

    rerender({ symbols: ['MSFT'] });
    await settle();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['MSFT'] }]);
    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });

  it('descarta las cotizaciones más antiguas que la que ya tiene', async () => {
    const { result } = renderHook(() => useLiveQuotes(['AAPL']));
    await connect();
    const newer = makeQuote('AAPL', { price: 110, minutes: 5 });
    await emitQuote(newer);

    await emitQuote(makeQuote('AAPL', { price: 90, minutes: 1 }));

    expect(result.current.AAPL).toBe(newer);
  });

  it('no vuelve a renderizar cuando llega la cotización de otro símbolo', async () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useLiveQuotes(['AAPL']);
    });
    await connect();
    await emitQuote(makeQuote('AAPL'));
    const before = renders;

    await emitQuote(makeQuote('MSFT'));

    expect(renders).toBe(before);
  });

  it('con una lista vacía no suscribe nada', async () => {
    renderHook(() => useLiveQuotes([]));
    await connect();

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([]);
  });
});

describe('useLiveQuote', () => {
  it('muestra la cotización inicial hasta que llega una en vivo', async () => {
    const initial = makeQuote('AAPL', { price: 100, minutes: 0 });
    const { result } = renderHook(() => useLiveQuote('aapl', initial));
    await connect();
    expect(result.current).toBe(initial);

    const live = makeQuote('AAPL', { price: 101, minutes: 3 });
    await emitQuote(live);

    expect(result.current).toBe(live);
  });

  it('no sustituye la inicial por una cotización en vivo más antigua', async () => {
    const initial = makeQuote('AAPL', { price: 100, minutes: 10 });
    const { result } = renderHook(() => useLiveQuote('AAPL', initial));
    await connect();

    await emitQuote(makeQuote('AAPL', { price: 90, minutes: 2 }));

    expect(result.current).toBe(initial);
  });

  it('devuelve null sin cotización inicial ni en vivo, y no suscribe sin símbolo', async () => {
    const withSymbol = renderHook(() => useLiveQuote('AAPL'));
    const withoutSymbol = renderHook(() => useLiveQuote(null, null));
    await connect();

    expect(withSymbol.result.current).toBeNull();
    expect(withoutSymbol.result.current).toBeNull();
    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });
});

describe('useRealtimeStatus', () => {
  it('sigue el estado de la conexión', async () => {
    const { result } = renderHook(() => useRealtimeStatus());
    expect(result.current).toBe('connecting');

    await connect();
    expect(result.current).toBe('online');

    act(() => socket.receive('disconnect'));
    expect(result.current).toBe('offline');
  });

  it('se puede usar en un componente', async () => {
    function Status() {
      return <span>{useRealtimeStatus()}</span>;
    }
    const { container } = render(<Status />);
    await connect();

    expect(container.textContent).toBe('online');
  });
});
