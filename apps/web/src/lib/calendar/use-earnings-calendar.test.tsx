// @vitest-environment jsdom
import type { EarningsCalendarResponse } from '@invertir/shared';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCalendar, makeCalendarState, makeEarning, makeEmptyDownload } from './test-fixtures';
import type { FetchCalendarWeek } from './types';
import {
  POLL_INTERVAL_MS,
  POLL_MAX_MS,
  REFRESH_INTERVAL_MS,
  isBusy,
  useEarningsCalendar,
  type InitialCalendar,
} from './use-earnings-calendar';

interface Deferred {
  resolve: (response: EarningsCalendarResponse) => void;
  reject: (error: unknown) => void;
  week: string;
  signal: AbortSignal;
}

/** Una API de prueba: cada petición queda pendiente hasta que el test la resuelve. */
function createApi() {
  const pending: Deferred[] = [];
  const fetchWeek = vi.fn<FetchCalendarWeek>(
    (week, signal) =>
      new Promise<EarningsCalendarResponse>((resolve, reject) => {
        pending.push({ resolve, reject, week, signal });
      }),
  );
  return {
    fetchWeek,
    pending,
    answer: async (response: EarningsCalendarResponse, index = 0) => {
      const [next] = pending.splice(index, 1);
      if (!next) throw new Error('No hay ninguna petición pendiente');
      await act(async () => next.resolve(response));
    },
    fail: async () => {
      const next = pending.shift();
      if (!next) throw new Error('No hay ninguna petición pendiente');
      await act(async () => next.reject(new Error('fallo')));
    },
  };
}

let visibility: DocumentVisibilityState = 'visible';
const setVisibility = (value: DocumentVisibilityState) => {
  visibility = value;
  document.dispatchEvent(new Event('visibilitychange'));
};
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T12:00:00.000Z'));
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

afterEach(() => {
  // Primero los temporizadores: nada de un test que se pase de tiempo debe seguir corriendo después.
  vi.clearAllTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const WEEK = '2026-12-07';
const serverInitial = (response: EarningsCalendarResponse | null): InitialCalendar => ({
  week: WEEK,
  response,
});
const ready = makeCalendar([makeEarning('AAPL')]);
const downloading = makeEmptyDownload();

describe('isBusy', () => {
  it('solo se espera cuando todavía no hay ningún día descargado y hay descarga en marcha', () => {
    expect(isBusy(makeEmptyDownload())).toBe(true);
    expect(isBusy(makeEmptyDownload({ status: 'pending', refreshing: false }))).toBe(true);
    expect(isBusy(makeEmptyDownload({ status: 'ready', refreshing: true }))).toBe(true);
  });

  it('no se espera con datos (aunque el worker refresque), sin respuesta ni con errores', () => {
    expect(isBusy(makeCalendar([], { state: makeCalendarState({ refreshing: true }) }))).toBe(
      false,
    );
    expect(isBusy(null)).toBe(false);
    expect(isBusy(makeEmptyDownload({ status: 'error', refreshing: false }))).toBe(false);
    expect(isBusy(makeEmptyDownload({ status: 'unavailable', refreshing: false }))).toBe(false);
    expect(isBusy(makeEmptyDownload({ status: 'ready', refreshing: false }))).toBe(false);
  });
});

describe('useEarningsCalendar: arranque', () => {
  it('con lo que cargó el servidor para esa semana no pide nada', () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(ready), fetchWeek: api.fetchWeek }),
    );

    expect(result.current.response).toBe(ready);
    expect(result.current.failed).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(api.fetchWeek).not.toHaveBeenCalled();
  });

  it('si el servidor no pudo pedirla, empieza fallida y no insiste hasta el refresco o un reintento', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(null), fetchWeek: api.fetchWeek }),
    );

    expect(result.current.response).toBeNull();
    expect(result.current.failed).toBe(true);
    expect(api.fetchWeek).not.toHaveBeenCalled();

    act(() => result.current.retry());
    expect(result.current.loading).toBe(true);
    expect(api.fetchWeek).toHaveBeenCalledWith(WEEK, expect.any(AbortSignal));
    await api.answer(ready);

    expect(result.current.response).toBe(ready);
    expect(result.current.failed).toBe(false);
    expect(result.current.loading).toBe(false);
  });

  it('si el servidor pidió OTRA semana (la de hoy en UTC), pide la buena nada más montarse', async () => {
    const api = createApi();
    const other = makeCalendar([makeEarning('MSFT')], { from: '2026-12-14', to: '2026-12-20' });
    const { result } = renderHook(() =>
      useEarningsCalendar({
        week: '2026-12-14',
        initial: serverInitial(ready),
        fetchWeek: api.fetchWeek,
      }),
    );

    // Nunca enseña la respuesta de la otra semana.
    expect(result.current.response).toBeNull();
    expect(result.current.loading).toBe(true);
    expect(api.fetchWeek).toHaveBeenCalledTimes(1);
    expect(api.fetchWeek).toHaveBeenCalledWith('2026-12-14', expect.any(AbortSignal));

    await api.answer(other);

    expect(result.current.response).toBe(other);
    expect(result.current.loading).toBe(false);
  });
});

describe('useEarningsCalendar: cambio de semana', () => {
  it('descarta lo cargado, cancela lo pendiente y empieza de nuevo con la semana nueva', async () => {
    const api = createApi();
    const { result, rerender } = renderHook(
      ({ week }) =>
        useEarningsCalendar({ week, initial: serverInitial(ready), fetchWeek: api.fetchWeek }),
      { initialProps: { week: WEEK } },
    );
    act(() => result.current.retry());
    const stale = api.pending[0]!;

    rerender({ week: '2026-12-14' });

    expect(stale.signal.aborted).toBe(true);
    expect(result.current.response).toBeNull();

    // La respuesta tardía de la semana anterior no se mezcla con la nueva.
    await act(async () => stale.resolve(makeCalendar([makeEarning('LATE')])));
    expect(result.current.response).toBeNull();

    const fresh = makeCalendar([makeEarning('NEW')], { from: '2026-12-14', to: '2026-12-20' });
    // La petición pendiente más reciente es la de la semana nueva (la 0 es la cancelada).
    await api.answer(fresh, 1);
    expect(result.current.response).toBe(fresh);
  });

  it('volver a la semana del servidor usa lo que este cargó sin pedirlo otra vez', () => {
    const api = createApi();
    const { result, rerender } = renderHook(
      ({ week }) =>
        useEarningsCalendar({ week, initial: serverInitial(ready), fetchWeek: api.fetchWeek }),
      { initialProps: { week: WEEK } },
    );

    rerender({ week: '2026-12-14' });
    rerender({ week: WEEK });

    expect(result.current.response).toBe(ready);
  });
});

describe('useEarningsCalendar: errores', () => {
  it('si falla un refresco, lo cargado sigue ahí y se marca como fallido', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(ready), fetchWeek: api.fetchWeek }),
    );

    act(() => result.current.retry());
    await api.fail();

    expect(result.current.response).toBe(ready);
    expect(result.current.failed).toBe(true);
    expect(result.current.loading).toBe(false);
  });

  it('una respuesta que no es el calendario cuenta como fallo y no llega a la pantalla', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(ready), fetchWeek: api.fetchWeek }),
    );

    act(() => result.current.retry());
    await api.answer({ items: 'no' } as never);

    expect(result.current.response).toBe(ready);
    expect(result.current.failed).toBe(true);
  });

  it('un reintento acertado limpia el fallo', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(null), fetchWeek: api.fetchWeek }),
    );

    act(() => result.current.retry());
    await api.fail();
    expect(result.current.failed).toBe(true);

    act(() => result.current.retry());
    await api.answer(ready);
    expect(result.current.failed).toBe(false);
    expect(result.current.response).toBe(ready);
  });

  it('ignora un reintento mientras hay una petición en curso (doble clic)', () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(null), fetchWeek: api.fetchWeek }),
    );

    act(() => result.current.retry());
    act(() => result.current.retry());

    expect(api.fetchWeek).toHaveBeenCalledTimes(1);
  });
});

describe('useEarningsCalendar: sondeo mientras se descarga', () => {
  it('pide la semana cada 3 segundos hasta que hay datos', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({
        week: WEEK,
        initial: serverInitial(downloading),
        fetchWeek: api.fetchWeek,
      }),
    );
    expect(result.current.busy).toBe(true);
    expect(POLL_INTERVAL_MS).toBe(3_000);

    await advance(POLL_INTERVAL_MS - 1);
    expect(api.fetchWeek).not.toHaveBeenCalled();
    await advance(1);
    expect(api.fetchWeek).toHaveBeenCalledTimes(1);
    await api.answer(downloading);

    await advance(POLL_INTERVAL_MS);
    expect(api.fetchWeek).toHaveBeenCalledTimes(2);
    await api.answer(ready);

    expect(result.current.busy).toBe(false);
    expect(result.current.response).toBe(ready);
    await advance(POLL_INTERVAL_MS * 3);
    expect(api.fetchWeek).toHaveBeenCalledTimes(2);
  });

  it('a los 45 segundos se detiene y avisa de que tarda más de lo normal', async () => {
    expect(POLL_MAX_MS).toBe(45_000);
    const fetchWeek = vi.fn<FetchCalendarWeek>(async () => downloading);
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(downloading), fetchWeek }),
    );

    await advance(POLL_MAX_MS - 1);
    expect(result.current.slow).toBe(false);
    await advance(1);
    expect(result.current.slow).toBe(true);

    const calls = fetchWeek.mock.calls.length;
    expect(calls).toBeGreaterThanOrEqual(14);
    await advance(POLL_INTERVAL_MS * 4);
    expect(fetchWeek).toHaveBeenCalledTimes(calls);
  });

  it('"Reintentar" tras agotarse el sondeo lo reanuda desde cero', async () => {
    const fetchWeek = vi.fn<FetchCalendarWeek>(async () => downloading);
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(downloading), fetchWeek }),
    );
    await advance(POLL_MAX_MS);
    expect(result.current.slow).toBe(true);
    const before = fetchWeek.mock.calls.length;

    await act(async () => result.current.retry());
    expect(result.current.slow).toBe(false);
    await advance(POLL_INTERVAL_MS);

    expect(fetchWeek.mock.calls.length).toBeGreaterThan(before + 1);
  });

  it('con la pestaña oculta no pide, y al volver pide enseguida', async () => {
    const fetchWeek = vi.fn<FetchCalendarWeek>(async () => downloading);
    renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(downloading), fetchWeek }),
    );

    visibility = 'hidden';
    await advance(POLL_INTERVAL_MS * 3);
    expect(fetchWeek).not.toHaveBeenCalled();

    await act(async () => setVisibility('visible'));
    expect(fetchWeek).toHaveBeenCalledTimes(1);
  });

  it('no sondea si ya hay datos aunque el worker esté refrescando', async () => {
    const withData = makeCalendar([makeEarning('AAPL')], {
      state: makeCalendarState({ refreshing: true }),
    });
    const fetchWeek = vi.fn<FetchCalendarWeek>(async () => withData);
    renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(withData), fetchWeek }),
    );

    await advance(POLL_INTERVAL_MS * 5);

    expect(fetchWeek).not.toHaveBeenCalled();
  });

  it('si el sondeo se agotó y la descarga termina por otra vía, el aviso desaparece', async () => {
    const api = createApi();
    const { result } = renderHook(() =>
      useEarningsCalendar({
        week: WEEK,
        initial: serverInitial(downloading),
        fetchWeek: api.fetchWeek,
      }),
    );
    // Las peticiones del sondeo se quedan sin responder; se agota el tiempo.
    await advance(POLL_MAX_MS);
    expect(result.current.slow).toBe(true);

    act(() => result.current.retry());
    await api.answer(ready, api.pending.length - 1);

    expect(result.current.slow).toBe(false);
  });
});

describe('useEarningsCalendar: refresco periódico', () => {
  it('refresca cada 15 minutos con la pestaña visible', async () => {
    expect(REFRESH_INTERVAL_MS).toBe(15 * 60_000);
    const updated = makeCalendar([makeEarning('AAPL'), makeEarning('MSFT')]);
    const fetchWeek = vi.fn<FetchCalendarWeek>(async () => updated);
    const { result } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(ready), fetchWeek }),
    );

    await advance(REFRESH_INTERVAL_MS - 1);
    expect(fetchWeek).not.toHaveBeenCalled();
    await advance(1);

    expect(fetchWeek).toHaveBeenCalledTimes(1);
    expect(result.current.response).toBe(updated);
    // La cuenta atrás vuelve a empezar tras cada petición.
    await advance(REFRESH_INTERVAL_MS);
    expect(fetchWeek).toHaveBeenCalledTimes(2);
  });

  it('con la pestaña oculta no refresca; al volver, si pasó el tiempo, lo hace', async () => {
    const fetchWeek = vi.fn<FetchCalendarWeek>(async () => ready);
    renderHook(() => useEarningsCalendar({ week: WEEK, initial: serverInitial(ready), fetchWeek }));

    visibility = 'hidden';
    await advance(REFRESH_INTERVAL_MS + 1_000);
    expect(fetchWeek).not.toHaveBeenCalled();

    await act(async () => setVisibility('visible'));
    expect(fetchWeek).toHaveBeenCalledTimes(1);
  });

  it('al volver antes de tiempo no refresca', async () => {
    const fetchWeek = vi.fn<FetchCalendarWeek>(async () => ready);
    renderHook(() => useEarningsCalendar({ week: WEEK, initial: serverInitial(ready), fetchWeek }));

    await advance(60_000);
    await act(async () => setVisibility('visible'));

    expect(fetchWeek).not.toHaveBeenCalled();
  });

  it('al desmontar cancela lo pendiente y no vuelve a pedir', async () => {
    const api = createApi();
    const { result, unmount } = renderHook(() =>
      useEarningsCalendar({ week: WEEK, initial: serverInitial(ready), fetchWeek: api.fetchWeek }),
    );
    act(() => result.current.retry());
    const pending = api.pending[0]!;

    unmount();
    expect(pending.signal.aborted).toBe(true);
    await advance(REFRESH_INTERVAL_MS * 2);

    expect(api.fetchWeek).toHaveBeenCalledTimes(1);
  });
});
