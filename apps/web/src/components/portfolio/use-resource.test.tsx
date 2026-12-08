// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useResource } from './use-resource';

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useResource', () => {
  it('carga al montar y entrega el dato', async () => {
    const fetcher = vi.fn().mockResolvedValue('uno');
    const { result } = renderHook(() => useResource('a', fetcher));
    expect(result.current).toMatchObject({ data: null, loading: true, error: null });

    await act(async () => {});
    expect(result.current).toMatchObject({ data: 'uno', loading: false, error: null });
  });

  it('con clave null no pide nada', async () => {
    const fetcher = vi.fn();
    renderHook(() => useResource(null, fetcher));
    await act(async () => {});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('al cambiar la clave borra el dato anterior y pide el nuevo', async () => {
    const fetcher = vi.fn(() => Promise.resolve('dato'));
    let key = 'a';
    const { result, rerender } = renderHook(() => useResource(key, fetcher));
    await act(async () => {});
    expect(result.current.data).toBe('dato');

    const next = deferred<string>();
    fetcher.mockImplementation(() => next.promise);
    key = 'b';
    rerender();
    expect(result.current).toMatchObject({ data: null, loading: true });

    await act(async () => next.resolve('nuevo'));
    expect(result.current.data).toBe('nuevo');
  });

  it('con keepWhile conserva el dato anterior mientras llega el nuevo', async () => {
    const fetcher = vi.fn().mockResolvedValue('antes');
    let key = '1Y';
    const { result, rerender } = renderHook(() => useResource(key, fetcher, 'USD'));
    await act(async () => {});

    const next = deferred<string>();
    fetcher.mockImplementation(() => next.promise);
    key = '5Y';
    rerender();
    expect(result.current).toMatchObject({ data: 'antes', loading: true });
    await act(async () => next.resolve('despues'));
    expect(result.current).toMatchObject({ data: 'despues', loading: false });
  });

  it('con keepWhile distinto no conserva el dato (cambió, por ejemplo, la divisa)', async () => {
    const fetcher = vi.fn().mockResolvedValue('usd');
    let keep = 'USD';
    let key = 'USD|1Y';
    const { result, rerender } = renderHook(() => useResource(key, fetcher, keep));
    await act(async () => {});

    fetcher.mockImplementation(() => new Promise(() => {}));
    keep = 'MXN';
    key = 'MXN|1Y';
    rerender();
    expect(result.current.data).toBeNull();
  });

  it('un fallo da error y un reintento lo limpia', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('caída')).mockResolvedValueOnce('ok');
    const { result } = renderHook(() => useResource('a', fetcher));
    await act(async () => {});
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.data).toBeNull();

    await act(async () => result.current.reload());
    expect(result.current).toMatchObject({ data: 'ok', error: null });
  });

  it('un fallo al refrescar no borra lo que ya se veía', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('visible').mockRejectedValueOnce(new Error('x'));
    const { result } = renderHook(() => useResource('a', fetcher));
    await act(async () => {});

    await act(async () => result.current.reload());
    expect(result.current.data).toBe('visible');
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.loading).toBe(false);
  });

  it('solo cuenta la última petición: la respuesta atrasada de la anterior se descarta', async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const fetcher = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { result } = renderHook(() => useResource('a', fetcher));

    act(() => result.current.reload());
    await act(async () => second.resolve('segunda'));
    await act(async () => first.resolve('primera'));
    expect(result.current.data).toBe('segunda');
  });

  it('cancela la petición en vuelo al desmontar', () => {
    let signal: AbortSignal | undefined;
    const fetcher = vi.fn((received: AbortSignal) => {
      signal = received;
      return new Promise<string>(() => {});
    });
    const { unmount } = renderHook(() => useResource('a', fetcher));
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});
