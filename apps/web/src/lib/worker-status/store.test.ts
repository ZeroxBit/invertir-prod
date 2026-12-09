// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiHealthResult } from '@/lib/api-health';
import { WORKER_POLL_MS, WorkerStatusStore } from './store';
import { onlineWith, setupWorkerStatus } from './test-utils';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

/** Deja correr las promesas pendientes (la respuesta de la consulta simulada). */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('WorkerStatusStore: estado', () => {
  it('antes de la primera respuesta es unknown', () => {
    const { store, fetchHealth } = setupWorkerStatus('down');

    expect(store.getSnapshot()).toBe('unknown');
    expect(fetchHealth).not.toHaveBeenCalled();
  });

  it.each(['up', 'down', 'unknown'] as const)(
    'refleja el estado %s que dice la API',
    async (status) => {
      const { store } = setupWorkerStatus(status);

      await store.refresh();

      expect(store.getSnapshot()).toBe(status);
    },
  );

  it('sin el campo worker en la respuesta (API anterior) sigue en unknown', async () => {
    const { store } = setupWorkerStatus(undefined);

    await store.refresh();

    expect(store.getSnapshot()).toBe('unknown');
  });

  it('con la API caída pasa a unknown: no se afirma nada que no se sepa', async () => {
    const { store, setWorker } = setupWorkerStatus('down');
    await store.refresh();
    expect(store.getSnapshot()).toBe('down');

    setWorker('offline');
    await store.refresh();

    expect(store.getSnapshot()).toBe('unknown');
  });

  it('si la consulta lanzara una excepción, queda en unknown y se puede volver a consultar', async () => {
    const fetchHealth = vi
      .fn<() => Promise<ApiHealthResult>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(onlineWith('down'));
    const store = new WorkerStatusStore({ fetchHealth });

    await store.refresh();
    expect(store.getSnapshot()).toBe('unknown');
    await store.refresh();
    expect(store.getSnapshot()).toBe('down');
  });

  it('avisa a los suscriptores solo cuando el estado cambia', async () => {
    const { store, setWorker } = setupWorkerStatus('down');
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    await settle();
    expect(listener).toHaveBeenCalledTimes(1);

    await store.refresh();
    expect(listener).toHaveBeenCalledTimes(1);

    setWorker('up');
    await store.refresh();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toBe('up');
    unsubscribe();
  });
});

describe('WorkerStatusStore: consulta periódica', () => {
  it('no consulta hasta que alguien se suscribe, y entonces consulta enseguida', async () => {
    const { store, fetchHealth } = setupWorkerStatus('down');
    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS * 3);
    expect(fetchHealth).not.toHaveBeenCalled();

    const unsubscribe = store.subscribe(() => {});
    expect(fetchHealth).toHaveBeenCalledTimes(1);
    await settle();
    expect(store.getSnapshot()).toBe('down');
    unsubscribe();
  });

  it('vuelve a consultar cada WORKER_POLL_MS y pasa de down a up cuando se arranca el worker', async () => {
    const { store, fetchHealth, setWorker } = setupWorkerStatus('down');
    const unsubscribe = store.subscribe(() => {});
    await settle();
    expect(store.getSnapshot()).toBe('down');

    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS - 1);
    expect(fetchHealth).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toBe('down');

    setWorker('up');
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchHealth).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toBe('up');
    unsubscribe();
  });

  it('también detecta que el worker se apaga', async () => {
    const { store, setWorker } = setupWorkerStatus('up');
    const unsubscribe = store.subscribe(() => {});
    await settle();
    expect(store.getSnapshot()).toBe('up');

    setWorker('down');
    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);

    expect(store.getSnapshot()).toBe('down');
    unsubscribe();
  });

  it('varios suscriptores comparten una sola consulta y un solo temporizador', async () => {
    const { store, fetchHealth } = setupWorkerStatus('down');
    const unsubscribes = [1, 2, 3].map(() => store.subscribe(() => {}));
    await settle();
    expect(fetchHealth).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    expect(fetchHealth).toHaveBeenCalledTimes(2);
    unsubscribes.forEach((unsubscribe) => unsubscribe());
  });

  it('deja de consultar cuando se va el último suscriptor, y conserva el último estado', async () => {
    const { store, fetchHealth } = setupWorkerStatus('down');
    const first = store.subscribe(() => {});
    const second = store.subscribe(() => {});
    await settle();

    first();
    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    expect(fetchHealth).toHaveBeenCalledTimes(2);

    second();
    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS * 5);
    expect(fetchHealth).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toBe('down');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('no lanza una consulta si la anterior sigue en curso', async () => {
    let resolve: (value: ApiHealthResult) => void = () => {};
    const fetchHealth = vi.fn(
      () =>
        new Promise<ApiHealthResult>((done) => {
          resolve = done;
        }),
    );
    const store = new WorkerStatusStore({ fetchHealth });
    const unsubscribe = store.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS * 3);
    expect(fetchHealth).toHaveBeenCalledTimes(1);

    resolve(onlineWith('down'));
    await settle();
    expect(store.getSnapshot()).toBe('down');
    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    expect(fetchHealth).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('con la pestaña oculta no consulta, y al volver a verse consulta de inmediato', async () => {
    const { store, fetchHealth, setWorker } = setupWorkerStatus('down');
    const unsubscribe = store.subscribe(() => {});
    await settle();
    expect(fetchHealth).toHaveBeenCalledTimes(1);

    setVisibility('hidden');
    setWorker('up');
    await vi.advanceTimersByTimeAsync(WORKER_POLL_MS * 3);
    expect(fetchHealth).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toBe('down');

    setVisibility('visible');
    await settle();
    expect(fetchHealth).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toBe('up');
    unsubscribe();
  });

  it('si se suscribe con la pestaña oculta, espera a que se vea para consultar', async () => {
    setVisibility('hidden');
    const { store, fetchHealth } = setupWorkerStatus('down');
    const unsubscribe = store.subscribe(() => {});
    expect(fetchHealth).not.toHaveBeenCalled();

    setVisibility('visible');
    await settle();

    expect(fetchHealth).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('el intervalo por defecto es de 10 segundos', () => {
    expect(WORKER_POLL_MS).toBe(10_000);
  });
});
