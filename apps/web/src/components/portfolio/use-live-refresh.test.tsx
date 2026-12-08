// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import { FALLBACK_REFRESH_MS, LIVE_REFRESH_MIN_MS, useLiveRefresh } from './use-live-refresh';

let socket: FakeSocket;

const emit = (symbol: string, price: number) =>
  act(async () => {
    socket.receive(WS_EVENTS.quote, makeQuote(symbol, { price }));
    await flushMicrotasks();
  });

beforeEach(() => {
  vi.useFakeTimers();
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
  vi.useRealTimers();
});

async function mount(refresh = vi.fn()) {
  const view = renderHook(() => useLiveRefresh(['AAPL', 'MSFT'], refresh));
  await act(async () => {
    socket.receive('connect');
    await flushMicrotasks();
  });
  return { refresh, ...view };
}

describe('useLiveRefresh', () => {
  it('no pide nada al montar ni sin cotizaciones', async () => {
    const { refresh } = await mount();
    await act(async () => {
      vi.advanceTimersByTime(FALLBACK_REFRESH_MS - 1);
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('una cotización provoca una petición, pero no antes del intervalo mínimo', async () => {
    const { refresh } = await mount();
    await emit('AAPL', 101);

    await act(async () => {
      vi.advanceTimersByTime(LIVE_REFRESH_MIN_MS - 1);
    });
    expect(refresh).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('agrupa: muchas cotizaciones seguidas dan una sola petición', async () => {
    const { refresh } = await mount();
    for (let price = 101; price < 111; price += 1) {
      await emit('AAPL', price);
      await emit('MSFT', price);
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
    }
    await act(async () => {
      vi.advanceTimersByTime(LIVE_REFRESH_MIN_MS);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('con cotizaciones constantes pide como mucho una vez por intervalo', async () => {
    const { refresh } = await mount();
    // 30 s de una cotización por segundo.
    for (let second = 0; second < 30; second += 1) {
      await emit('AAPL', 100 + second);
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(30 / (LIVE_REFRESH_MIN_MS / 1000) + 1);
  });

  it('una cotización de un símbolo que no es suyo no cuenta', async () => {
    const { refresh } = await mount();
    await emit('TSLA', 250);
    await act(async () => {
      vi.advanceTimersByTime(LIVE_REFRESH_MIN_MS * 2);
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('de respaldo, pide cada minuto aunque no lleguen cotizaciones', async () => {
    const { refresh } = await mount();
    await act(async () => {
      vi.advanceTimersByTime(FALLBACK_REFRESH_MS);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(FALLBACK_REFRESH_MS);
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('con la pestaña oculta no pide de respaldo', async () => {
    const { refresh } = await mount();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => {
      vi.advanceTimersByTime(FALLBACK_REFRESH_MS * 2);
    });
    expect(refresh).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('al desmontar cancela lo pendiente', async () => {
    const { refresh, unmount } = await mount();
    await emit('AAPL', 101);
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(FALLBACK_REFRESH_MS * 2);
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});
