import { describe, expect, it, vi } from 'vitest';

import { NEWS_EMPTY_RETRY_MS } from '../constants';
import { fetchWithEmptyRetry } from './empty-retry';

describe('fetchWithEmptyRetry', () => {
  it('con datos a la primera, no espera ni repite', async () => {
    const fetch = vi.fn(async () => [1, 2]);
    const sleep = vi.fn(async () => undefined);

    expect(await fetchWithEmptyRetry(fetch, sleep)).toEqual([1, 2]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('ante una lista vacía espera 2 s y pregunta UNA vez más', async () => {
    const fetch = vi
      .fn<() => Promise<number[]>>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([7]);
    const sleep = vi.fn(async () => undefined);

    expect(await fetchWithEmptyRetry(fetch, sleep)).toEqual([7]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(NEWS_EMPTY_RETRY_MS);
    expect(NEWS_EMPTY_RETRY_MS).toBe(2000);
  });

  it('si la segunda también viene vacía, la acepta y no pregunta una tercera vez', async () => {
    const fetch = vi.fn(async () => [] as number[]);
    const sleep = vi.fn(async () => undefined);

    expect(await fetchWithEmptyRetry(fetch, sleep)).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('un error de cualquiera de las dos peticiones se propaga', async () => {
    const boom = new Error('boom');
    await expect(
      fetchWithEmptyRetry(
        async () => {
          throw boom;
        },
        async () => undefined,
      ),
    ).rejects.toBe(boom);

    const second = vi
      .fn<() => Promise<number[]>>()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(boom);
    await expect(fetchWithEmptyRetry(second, async () => undefined)).rejects.toBe(boom);
  });

  it('usa el reloj de verdad si no se le da otra espera (con temporizadores falsos)', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi
        .fn<() => Promise<number[]>>()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([1]);
      const pending = fetchWithEmptyRetry(fetch);
      await vi.advanceTimersByTimeAsync(NEWS_EMPTY_RETRY_MS - 1);
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual([1]);
    } finally {
      vi.useRealTimers();
    }
  });
});
