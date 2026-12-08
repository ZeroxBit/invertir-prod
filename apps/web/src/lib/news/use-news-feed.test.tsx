// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeLoadState, makePage } from './test-fixtures';
import type { FetchNewsPage, NewsPage } from './types';
import {
  POLL_INTERVAL_MS,
  POLL_MAX_MS,
  REFRESH_INTERVAL_MS,
  isBusy,
  useNewsFeed,
} from './use-news-feed';

interface Deferred {
  resolve: (page: NewsPage) => void;
  reject: (error: unknown) => void;
  cursor: string | undefined;
  signal: AbortSignal;
}

/** Una API de prueba: cada petición queda pendiente hasta que el test la resuelve. */
function createApi() {
  const pending: Deferred[] = [];
  const fetchPage = vi.fn<FetchNewsPage>(
    (cursor, signal) =>
      new Promise<NewsPage>((resolve, reject) => {
        pending.push({ resolve, reject, cursor, signal });
      }),
  );
  return {
    fetchPage,
    pending,
    /** Resuelve la petición pendiente más antigua (o la que esté en `index`). */
    answer: async (page: NewsPage, index = 0) => {
      const [next] = pending.splice(index, 1);
      if (!next) throw new Error('No hay ninguna petición pendiente');
      await act(async () => next.resolve(page));
    },
    fail: async () => {
      const next = pending.shift();
      if (!next) throw new Error('No hay ninguna petición pendiente');
      await act(async () => next.reject(new Error('fallo')));
    },
  };
}

/** Una API que contesta al instante con lo que devuelva `respond` (para los sondeos). */
function createInstantApi(respond: (call: number) => NewsPage) {
  let calls = 0;
  const fetchPage = vi.fn<FetchNewsPage>(async () => respond(++calls));
  return fetchPage;
}

let visibility: DocumentVisibilityState = 'visible';
const setVisibility = (value: DocumentVisibilityState) => {
  visibility = value;
  document.dispatchEvent(new Event('visibilitychange'));
};
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'));
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const ids = (result: { current: { items: { id: number }[] } }) =>
  result.current.items.map((item) => item.id);

const BUSY = makeLoadState({ status: 'ready', refreshing: true });
const PENDING_BUSY = makeLoadState({ status: 'pending', refreshing: true, updatedAt: null });

describe('isBusy', () => {
  it('hay descarga en marcha con refreshing, con loading y, sin noticias, con pending', () => {
    expect(isBusy(makeLoadState({ refreshing: true }), true)).toBe(true);
    expect(isBusy(makeLoadState({ status: 'loading' }), true)).toBe(true);
    expect(isBusy(makeLoadState({ status: 'pending' }), false)).toBe(true);
  });

  it('no hay descarga en marcha con ready, con pending si ya hay noticias, ni sin estado', () => {
    expect(isBusy(makeLoadState(), true)).toBe(false);
    expect(isBusy(makeLoadState(), false)).toBe(false);
    expect(isBusy(makeLoadState({ status: 'pending' }), true)).toBe(false);
    expect(isBusy(makeLoadState({ status: 'error', message: 'x' }), false)).toBe(false);
    expect(isBusy(null, false)).toBe(false);
  });
});

describe('useNewsFeed: Cargar más', () => {
  it('pide la página con el cursor y añade las noticias sin repetir ninguna', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([6, 5, 4], { nextCursor: 'c1' }),
        fetchPage: api.fetchPage,
      }),
    );
    expect(result.current.hasMore).toBe(true);

    act(() => result.current.loadMore());
    expect(api.fetchPage).toHaveBeenCalledWith('c1', expect.any(AbortSignal));
    expect(result.current.loadingMore).toBe(true);
    // La 4 ya estaba (una noticia nueva desplazó la frontera de la página).
    await api.answer(makePage([4, 3, 2], { nextCursor: null }));

    expect(ids(result)).toEqual([6, 5, 4, 3, 2]);
    expect(result.current.loadingMore).toBe(false);
    expect(result.current.hasMore).toBe(false);
  });

  it('un doble clic no hace dos peticiones', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([3, 2, 1], { nextCursor: 'c1' }),
        fetchPage: api.fetchPage,
      }),
    );

    act(() => {
      result.current.loadMore();
      result.current.loadMore();
    });
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
    await api.answer(makePage([0], { nextCursor: 'c2' }));
    // Ya terminó: otro clic sí pide la siguiente.
    act(() => result.current.loadMore());

    expect(api.fetchPage).toHaveBeenCalledTimes(2);
    expect(api.fetchPage).toHaveBeenLastCalledWith('c2', expect.any(AbortSignal));
  });

  it('un error no borra lo cargado y se puede reintentar', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([3, 2, 1], { nextCursor: 'c1' }),
        fetchPage: api.fetchPage,
      }),
    );

    act(() => result.current.loadMore());
    await api.fail();

    expect(result.current.moreFailed).toBe(true);
    expect(result.current.loadingMore).toBe(false);
    expect(ids(result)).toEqual([3, 2, 1]);
    expect(result.current.hasMore).toBe(true);

    act(() => result.current.loadMore());
    expect(result.current.moreFailed).toBe(false);
    await api.answer(makePage([0], { nextCursor: null }));

    expect(ids(result)).toEqual([3, 2, 1, 0]);
    expect(result.current.moreFailed).toBe(false);
  });

  it('sin más páginas no pide nada', () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([2, 1]), fetchPage: api.fetchPage }),
    );

    act(() => result.current.loadMore());

    expect(api.fetchPage).not.toHaveBeenCalled();
  });
});

describe('useNewsFeed: sondeo mientras hay una descarga en marcha', () => {
  it('sin descarga en marcha no sondea', async () => {
    const api = createApi();
    renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([2, 1]), fetchPage: api.fetchPage }),
    );

    await advance(POLL_INTERVAL_MS * 5);

    expect(api.fetchPage).not.toHaveBeenCalled();
  });

  it('con refreshing pide la primera página cada 2 s hasta que termina', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([], { state: PENDING_BUSY }),
        fetchPage: api.fetchPage,
      }),
    );
    expect(result.current.busy).toBe(true);

    await advance(POLL_INTERVAL_MS - 1);
    expect(api.fetchPage).not.toHaveBeenCalled();
    await advance(1);
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
    expect(api.fetchPage).toHaveBeenLastCalledWith(undefined, expect.any(AbortSignal));

    // Sigue la descarga: nuevo sondeo 2 s DESPUÉS de recibir la respuesta.
    await api.answer(makePage([], { state: BUSY }));
    await advance(POLL_INTERVAL_MS);
    expect(api.fetchPage).toHaveBeenCalledTimes(2);

    // Llegan las noticias y la descarga termina: se acaba el sondeo.
    await api.answer(makePage([3, 2, 1], { state: makeLoadState() }));
    expect(ids(result)).toEqual([3, 2, 1]);
    expect(result.current.busy).toBe(false);
    await advance(POLL_INTERVAL_MS * 5);
    expect(api.fetchPage).toHaveBeenCalledTimes(2);
  });

  it('con noticias ya cargadas y refreshing, funde las nuevas que llegan', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([3, 2, 1], { nextCursor: 'viejo', state: BUSY }),
        fetchPage: api.fetchPage,
      }),
    );

    await advance(POLL_INTERVAL_MS);
    await api.answer(makePage([5, 4, 3], { nextCursor: 'nuevo', state: makeLoadState() }));

    expect(ids(result)).toEqual([5, 4, 3, 2, 1]);
    expect(result.current.busy).toBe(false);
  });

  it('se detiene a los 45 s y avisa de que tarda más de lo normal', async () => {
    const fetchPage = createInstantApi(() => makePage([], { state: PENDING_BUSY }));
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([], { state: PENDING_BUSY }), fetchPage }),
    );

    await advance(POLL_MAX_MS - 1);
    expect(result.current.slow).toBe(false);
    const callsBefore = fetchPage.mock.calls.length;
    expect(callsBefore).toBe(Math.floor((POLL_MAX_MS - 1) / POLL_INTERVAL_MS));

    await advance(1);
    expect(result.current.slow).toBe(true);
    expect(result.current.busy).toBe(true);

    await advance(POLL_MAX_MS * 2);
    expect(fetchPage.mock.calls.length).toBe(callsBefore);
  });

  it('"Reintentar" tras el límite pide la primera página y reanuda el sondeo', async () => {
    const fetchPage = createInstantApi((call) =>
      call <= 22
        ? makePage([], { state: PENDING_BUSY })
        : call === 23
          ? makePage([], { state: PENDING_BUSY })
          : makePage([1], { state: makeLoadState() }),
    );
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([], { state: PENDING_BUSY }), fetchPage }),
    );
    await advance(POLL_MAX_MS);
    expect(result.current.slow).toBe(true);
    expect(fetchPage).toHaveBeenCalledTimes(22);

    await act(async () => result.current.retry());
    expect(fetchPage).toHaveBeenCalledTimes(23);
    expect(result.current.slow).toBe(false);

    // Vuelve a sondear cada 2 s con un nuevo límite de 45 s.
    await advance(POLL_INTERVAL_MS);
    expect(fetchPage).toHaveBeenCalledTimes(24);
    expect(ids(result)).toEqual([1]);
    expect(result.current.busy).toBe(false);
  });

  it('con la pestaña oculta no pregunta y al volver pregunta enseguida', async () => {
    const api = createApi();
    renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([], { state: PENDING_BUSY }),
        fetchPage: api.fetchPage,
      }),
    );

    act(() => setVisibility('hidden'));
    await advance(POLL_INTERVAL_MS * 4);
    expect(api.fetchPage).not.toHaveBeenCalled();

    await act(async () => setVisibility('visible'));
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
  });

  it('no encadena sondeos mientras una petición sigue sin responder', async () => {
    const api = createApi();
    renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([], { state: PENDING_BUSY }),
        fetchPage: api.fetchPage,
      }),
    );

    await advance(POLL_INTERVAL_MS);
    await advance(POLL_INTERVAL_MS * 3);
    await act(async () => setVisibility('visible'));

    expect(api.fetchPage).toHaveBeenCalledTimes(1);
  });

  it('un fallo de red durante el sondeo no lo detiene', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([], { state: PENDING_BUSY }),
        fetchPage: api.fetchPage,
      }),
    );

    await advance(POLL_INTERVAL_MS);
    await api.fail();
    expect(result.current.failed).toBe(true);

    await advance(POLL_INTERVAL_MS);
    expect(api.fetchPage).toHaveBeenCalledTimes(2);
    await api.answer(makePage([2, 1]));
    expect(result.current.failed).toBe(false);
    expect(ids(result)).toEqual([2, 1]);
  });
});

describe('useNewsFeed: refresco de la primera página', () => {
  it('cada 5 minutos pide la primera página y la funde con lo cargado', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([3, 2, 1], { nextCursor: 'c1' }),
        fetchPage: api.fetchPage,
      }),
    );

    await advance(REFRESH_INTERVAL_MS - 1);
    expect(api.fetchPage).not.toHaveBeenCalled();
    await advance(1);
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
    await api.answer(makePage([5, 4, 3], { nextCursor: 'c9' }));

    expect(ids(result)).toEqual([5, 4, 3, 2, 1]);
    // El cursor es el de lo ya cargado (llega más atrás).
    act(() => result.current.loadMore());
    expect(api.fetchPage).toHaveBeenLastCalledWith('c1', expect.any(AbortSignal));
  });

  it('la cuenta de 5 minutos empieza tras cada petición', async () => {
    const api = createApi();
    renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([2, 1]), fetchPage: api.fetchPage }),
    );

    await advance(REFRESH_INTERVAL_MS);
    await api.answer(makePage([2, 1]));
    await advance(REFRESH_INTERVAL_MS - 1);
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(api.fetchPage).toHaveBeenCalledTimes(2);
  });

  it('con un hueco sustituye la lista entera por la página nueva y su cursor', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([6, 5, 4], { nextCursor: 'viejo' }),
        fetchPage: api.fetchPage,
      }),
    );

    await advance(REFRESH_INTERVAL_MS);
    await api.answer(makePage([30, 29, 28], { nextCursor: 'nuevo' }));

    expect(ids(result)).toEqual([30, 29, 28]);
    act(() => result.current.loadMore());
    expect(api.fetchPage).toHaveBeenLastCalledWith('nuevo', expect.any(AbortSignal));
  });

  it('con la pestaña oculta no refresca, y al volver tras más de 5 minutos sí', async () => {
    const api = createApi();
    renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([2, 1]), fetchPage: api.fetchPage }),
    );

    act(() => setVisibility('hidden'));
    await advance(REFRESH_INTERVAL_MS * 2);
    expect(api.fetchPage).not.toHaveBeenCalled();

    await act(async () => setVisibility('visible'));
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
  });

  it('al volver a la pestaña antes de 5 minutos no refresca', async () => {
    const api = createApi();
    renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([2, 1]), fetchPage: api.fetchPage }),
    );

    act(() => setVisibility('hidden'));
    await advance(REFRESH_INTERVAL_MS - 1000);
    await act(async () => setVisibility('visible'));

    expect(api.fetchPage).not.toHaveBeenCalled();
  });

  it('si el refresco falla se conserva lo cargado y se avisa', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: makePage([2, 1]), fetchPage: api.fetchPage }),
    );

    await advance(REFRESH_INTERVAL_MS);
    await api.fail();

    expect(result.current.failed).toBe(true);
    expect(ids(result)).toEqual([2, 1]);
  });
});

describe('useNewsFeed: sin primera página del servidor', () => {
  it('empieza fallida; "Reintentar" la pide y se queda con ella', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: null, fetchPage: api.fetchPage }),
    );
    expect(result.current.failed).toBe(true);
    expect(result.current.loadState).toBeNull();
    expect(result.current.items).toEqual([]);

    act(() => result.current.retry());
    expect(result.current.loadingFirst).toBe(true);
    await api.answer(makePage([2, 1], { nextCursor: 'c' }));

    expect(result.current.failed).toBe(false);
    expect(result.current.loadingFirst).toBe(false);
    expect(ids(result)).toEqual([2, 1]);
    expect(result.current.hasMore).toBe(true);
  });

  it('un reintento que falla sigue fallido; dos clics seguidos hacen una petición', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: null, fetchPage: api.fetchPage }),
    );

    act(() => {
      result.current.retry();
      result.current.retry();
    });
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
    await api.fail();

    expect(result.current.failed).toBe(true);
    expect(result.current.loadingFirst).toBe(false);
  });

  it('una respuesta que no es una página cuenta como fallo', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: null, fetchPage: api.fetchPage }),
    );

    act(() => result.current.retry());
    await api.answer({ sections: [] } as unknown as NewsPage);

    expect(result.current.failed).toBe(true);
    expect(result.current.items).toEqual([]);
  });

  it('guarda el ámbito (scope) de la primera página', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({ feedKey: 'a', initial: null, fetchPage: api.fetchPage }),
    );

    act(() => result.current.retry());
    await api.answer(makePage([1], { scope: { kind: 'similar', symbol: 'SPY', sameIndex: true } }));

    expect(result.current.scope).toEqual({ kind: 'similar', symbol: 'SPY', sameIndex: true });
  });
});

describe('useNewsFeed: cancelación y carreras', () => {
  it('al desmontar cancela lo pendiente y no vuelve a pedir nada', async () => {
    const api = createApi();
    const { result, unmount } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([3, 2, 1], { nextCursor: 'c1', state: BUSY }),
        fetchPage: api.fetchPage,
      }),
    );
    act(() => result.current.loadMore());
    const signal = api.pending[0]?.signal;
    expect(signal?.aborted).toBe(false);

    unmount();

    expect(signal?.aborted).toBe(true);
    await advance(REFRESH_INTERVAL_MS * 2);
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
  });

  it('una respuesta que llega tras desmontar no hace nada (ni avisos de React)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = createApi();
    const { result, unmount } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([3, 2, 1], { nextCursor: 'c1' }),
        fetchPage: api.fetchPage,
      }),
    );
    act(() => result.current.loadMore());
    unmount();

    await api.answer(makePage([0]));

    expect(consoleError).not.toHaveBeenCalled();
  });

  it('al cambiar de lista cancela lo pendiente y empieza de cero con la primera página nueva', async () => {
    const api = createApi();
    const { result, rerender } = renderHook(
      (props: { feedKey: string; initial: NewsPage }) =>
        useNewsFeed({ ...props, fetchPage: api.fetchPage }),
      {
        initialProps: {
          feedKey: 'cripto',
          initial: makePage([13, 12, 11], { nextCursor: 'cripto-1', state: BUSY }),
        },
      },
    );
    act(() => result.current.loadMore());
    const oldSignal = api.pending[0]?.signal;

    rerender({ feedKey: 'divisas', initial: makePage([103, 102], { nextCursor: null }) });

    expect(oldSignal?.aborted).toBe(true);
    expect(ids(result)).toEqual([103, 102]);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loadingMore).toBe(false);
    expect(result.current.busy).toBe(false);
  });

  it('la respuesta tardía de la lista anterior no se mezcla con la nueva', async () => {
    const api = createApi();
    const { result, rerender } = renderHook(
      (props: { feedKey: string; initial: NewsPage }) =>
        useNewsFeed({ ...props, fetchPage: api.fetchPage }),
      {
        initialProps: {
          feedKey: 'cripto',
          // Mismo cursor en las dos listas: solo la cancelación y la clave las distinguen.
          initial: makePage([13, 12, 11], { nextCursor: 'c1' }),
        },
      },
    );
    act(() => result.current.loadMore());
    rerender({ feedKey: 'divisas', initial: makePage([103, 102], { nextCursor: 'c1' }) });

    // Responde la petición de "cripto" cuando ya se ve "divisas".
    await api.answer(makePage([10, 9], { nextCursor: null }));

    expect(ids(result)).toEqual([103, 102]);
    expect(result.current.hasMore).toBe(true);

    // Y "Cargar más" ya es de la lista nueva, con su cursor.
    act(() => result.current.loadMore());
    expect(api.fetchPage).toHaveBeenCalledTimes(2);
    expect(api.pending[0]?.signal.aborted).toBe(false);
  });

  it('un sondeo en marcha de la lista anterior no entra en la nueva', async () => {
    const api = createApi();
    const { result, rerender } = renderHook(
      (props: { feedKey: string; initial: NewsPage }) =>
        useNewsFeed({ ...props, fetchPage: api.fetchPage }),
      {
        initialProps: { feedKey: 'a', initial: makePage([], { state: PENDING_BUSY }) },
      },
    );
    await advance(POLL_INTERVAL_MS);
    expect(api.pending).toHaveLength(1);

    rerender({ feedKey: 'b', initial: makePage([7, 6]) });
    await api.answer(makePage([2, 1]));

    expect(ids(result)).toEqual([7, 6]);
    await advance(POLL_INTERVAL_MS * 5);
    expect(api.fetchPage).toHaveBeenCalledTimes(1);
  });

  it('una página de "Cargar más" que llega tras un hueco (otro cursor) se descarta', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useNewsFeed({
        feedKey: 'a',
        initial: makePage([6, 5, 4], { nextCursor: 'viejo' }),
        fetchPage: api.fetchPage,
      }),
    );
    act(() => result.current.loadMore()); // pide con 'viejo' y tarda
    await advance(REFRESH_INTERVAL_MS); // mientras tanto, el refresco de la primera página
    expect(api.pending.map((request) => request.cursor)).toEqual(['viejo', undefined]);

    // El refresco no comparte nada con lo cargado y hay más páginas: sustituye la lista.
    await api.answer(makePage([30, 29, 28], { nextCursor: 'nuevo' }), 1);
    expect(ids(result)).toEqual([30, 29, 28]);

    // La página antigua llega tarde: ya no encaja con el cursor de la lista y no se añade.
    await api.answer(makePage([3, 2, 1], { nextCursor: null }));

    expect(ids(result)).toEqual([30, 29, 28]);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.loadingMore).toBe(false);
  });
});
