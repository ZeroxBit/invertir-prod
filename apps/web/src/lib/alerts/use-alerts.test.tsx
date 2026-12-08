// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { notifyAlertsChanged } from './events';
import { makeAlert, makeAlertsResponse } from './test-utils';
import { ALERTS_FOCUS_MIN_INTERVAL_MS, ALERTS_REFRESH_INTERVAL_MS, useAlerts } from './use-alerts';

const getAlerts = vi.hoisted(() => vi.fn());
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getAlerts,
}));

beforeEach(() => {
  getAlerts.mockReset();
  getAlerts.mockImplementation(async () => makeAlertsResponse([makeAlert(1), makeAlert(2)]));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useAlerts', () => {
  it('carga las alertas (con "loading" al principio) y pide las de un símbolo si se indica', async () => {
    const { result } = renderHook(() => useAlerts('AAPL'));
    expect(result.current.status).toBe('loading');

    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(getAlerts).toHaveBeenCalledWith('AAPL', expect.objectContaining({ cache: 'no-store' }));
    expect(result.current.data?.items.map((item) => item.id)).toEqual([1, 2]);
    expect(result.current.data?.max).toBe(50);
  });

  it('sin datos y con la API caída queda en "error"; refetch lo recupera', async () => {
    getAlerts.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    const { result } = renderHook(() => useAlerts());
    await waitFor(() => expect(result.current.status).toBe('error'));

    await act(async () => {
      await result.current.refetch();
    });

    expect(result.current.status).toBe('ready');
    expect(result.current.stale).toBe(false);
  });

  it('con datos y un refresco fallido conserva lo que tenía y marca "stale"', async () => {
    const { result } = renderHook(() => useAlerts());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    getAlerts.mockRejectedValueOnce(new ApiError(0, null, { kind: 'timeout' }));
    await act(async () => {
      await result.current.refetch();
    });

    expect(result.current.status).toBe('ready');
    expect(result.current.stale).toBe(true);
    expect(result.current.data?.items).toHaveLength(2);
  });

  it('las peticiones simultáneas se juntan: una en vuelo y, si algo cambió, una más al terminar', async () => {
    let finish!: (value: ReturnType<typeof makeAlertsResponse>) => void;
    getAlerts.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const { result } = renderHook(() => useAlerts());
    expect(getAlerts).toHaveBeenCalledTimes(1);

    void result.current.refetch();
    void result.current.refetch();
    expect(getAlerts).toHaveBeenCalledTimes(1);
    await act(async () => finish(makeAlertsResponse([makeAlert(1)])));

    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.data?.items).toHaveLength(2));
  });

  it('vuelve a pedir las alertas cuando otro componente avisa de un cambio', async () => {
    const { result } = renderHook(() => useAlerts());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    getAlerts.mockImplementation(async () => makeAlertsResponse([makeAlert(1)]));

    await act(async () => notifyAlertsChanged());

    await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
  });

  it('al recuperar el foco refresca, pero no más de una vez cada 3 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { result } = renderHook(() => useAlerts());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(getAlerts).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + ALERTS_FOCUS_MIN_INTERVAL_MS + 1);

    await act(async () => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(2));
    await act(async () => window.dispatchEvent(new Event('focus')));

    expect(getAlerts).toHaveBeenCalledTimes(2);
  });

  it('refresca cada minuto con la página visible', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    renderHook(() => useAlerts());
    await act(async () => {});
    expect(getAlerts).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ALERTS_REFRESH_INTERVAL_MS);
    });

    expect(getAlerts).toHaveBeenCalledTimes(2);
  });

  it('replace y remove actualizan la lista sin pedirla otra vez', async () => {
    const { result } = renderHook(() => useAlerts());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => result.current.replace(makeAlert(1, { status: 'paused' })));
    expect(result.current.data?.items.find((item) => item.id === 1)?.status).toBe('paused');

    act(() => result.current.remove(2));
    expect(result.current.data?.items.map((item) => item.id)).toEqual([1]);
    expect(getAlerts).toHaveBeenCalledTimes(1);
  });

  it('al desmontar no actualiza estado ni deja temporizadores', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { unmount } = renderHook(() => useAlerts());
    await act(async () => {});
    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ALERTS_REFRESH_INTERVAL_MS * 2);
    });

    expect(getAlerts).toHaveBeenCalledTimes(1);
  });
});
