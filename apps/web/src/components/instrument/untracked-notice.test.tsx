// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithFavorites, setupFavorites } from '@/components/favorites/test-helpers';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi } from '@/lib/favorites/test-utils';
import { WORKER_POLL_MS, WorkerStatusProvider } from '@/lib/worker-status';
import { setupWorkerStatus } from '@/lib/worker-status/test-utils';
import { makeForex, makeInstrument } from './test-fixtures';
import { FOLLOW_POLL_MS, FOLLOW_SLOW_AFTER_MS, UntrackedNotice } from './untracked-notice';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

beforeEach(() => {
  refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

const untracked = (overrides = {}) => makeInstrument({ tracked: false, ...overrides });
const text = (element: HTMLElement) => (element.textContent ?? '').replace(/\s+/g, ' ');

describe('UntrackedNotice: acciones y ETF', () => {
  it('dice que sus precios y gráficos no se actualizan y cómo seguirlo (añadirlo a favoritos)', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    const note = screen.getByRole('note');
    expect(text(note)).toContain(
      'Este instrumento no está en seguimiento: sus precios y gráficos no se actualizan.',
    );
    expect(text(note)).toContain(
      'Añádelo a favoritos para seguirlo; tendrá datos en unos segundos.',
    );
  });

  it('ya no habla de TRACKED_SYMBOLS ni de reiniciar el worker', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    const note = screen.getByRole('note');
    expect(text(note)).not.toContain('TRACKED_SYMBOLS');
    expect(text(note)).not.toContain('worker');
    expect(note.querySelectorAll('code')).toHaveLength(0);
  });

  it('lleva un botón "Seguir AAPL" activo', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    const button = screen.getByRole('button', { name: 'Seguir AAPL' }) as HTMLButtonElement;
    expect(button.type).toBe('button');
    expect(button.disabled).toBe(false);
  });

  it('un ETF también se puede seguir desde el aviso', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(
      <UntrackedNotice instrument={untracked({ symbol: 'SPY', name: 'SPDR', type: 'etf' })} />,
      store,
    );

    expect(screen.getByRole('button', { name: 'Seguir SPY' })).toBeTruthy();
  });

  it('al pulsar lo añade a favoritos y el aviso pasa a "Cargando sus datos…"', async () => {
    const { api, store } = setupFavorites([]);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Seguir AAPL' }));
      await store.settled();
    });

    expect(api.callsOf('add')).toEqual(['AAPL']);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(text(status)).toContain('Cargando sus datos…');
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Seguir AAPL' })).toBeNull();
  });

  it('el cambio se ve antes de que responda la API', async () => {
    const { api, store } = setupFavorites([]);
    api.hold = true;
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Seguir AAPL' }));
    });

    expect(screen.getByText('Cargando sus datos…')).toBeTruthy();
    // Aparece en "Mis favoritos" con los datos del instrumento, sin esperar a la API.
    expect(store.getSnapshot().items.map((item) => item.instrument.name)).toEqual(['Apple Inc.']);
    api.hold = false;
    await act(async () => {
      api.releaseNext();
      await store.settled();
    });
  });

  it('si ya es favorito (pero el worker aún no lo sigue) sale directamente "Cargando sus datos…"', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    expect(screen.getByText('Cargando sus datos…')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('si el aviso se quita al quitarlo de favoritos, vuelve el botón', async () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);
    expect(screen.getByText('Cargando sus datos…')).toBeTruthy();

    await act(async () => {
      store.toggle('AAPL');
      await store.settled();
    });

    expect(screen.getByRole('button', { name: 'Seguir AAPL' })).toBeTruthy();
    expect(screen.queryByText('Cargando sus datos…')).toBeNull();
  });

  it('mientras se carga la lista de favoritos el botón está desactivado', () => {
    const store = new FavoritesStore({ api: new FakeFavoritesApi(), createChannel: () => null });
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    expect(
      (screen.getByRole('button', { name: 'Seguir AAPL' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('con el máximo de favoritos no se puede añadir otro y lo dice', () => {
    const symbols = Array.from({ length: 30 }, (_, index) => `S${index}`);
    const { store } = setupFavorites(symbols, { max: 30 });
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    expect(
      (screen.getByRole('button', { name: 'Seguir AAPL' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText('Máximo 30 favoritos')).toBeTruthy();
  });

  it('sin proveedor de favoritos queda la explicación de TRACKED_SYMBOLS (no hay a quién marcar)', () => {
    render(<UntrackedNotice instrument={untracked()} />);

    expect(text(screen.getByRole('note'))).toContain('TRACKED_SYMBOLS');
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('UntrackedNotice: esperar a que haya datos', () => {
  it('refresca la página cada 3 segundos mientras carga', () => {
    vi.useFakeTimers();
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);
    expect(refresh).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(FOLLOW_POLL_MS);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(FOLLOW_POLL_MS * 2);
    });
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('no refresca mientras solo se muestra el botón', () => {
    vi.useFakeTimers();
    const { store } = setupFavorites([]);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    act(() => {
      vi.advanceTimersByTime(FOLLOW_POLL_MS * 5);
    });

    expect(refresh).not.toHaveBeenCalled();
  });

  it('deja de refrescar cuando el aviso desaparece (el layout lo quita al pasar a seguimiento)', () => {
    vi.useFakeTimers();
    const { store } = setupFavorites(['AAPL']);
    const { unmount } = renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    act(() => {
      vi.advanceTimersByTime(FOLLOW_POLL_MS);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    unmount();
    act(() => {
      vi.advanceTimersByTime(FOLLOW_POLL_MS * 5);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('pasado un minuto avisa de que tarda más de lo normal', () => {
    vi.useFakeTimers();
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);
    expect(screen.queryByText(/tardando más de lo normal/)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(FOLLOW_SLOW_AFTER_MS);
    });

    expect(screen.getByText(/Está tardando más de lo normal/)).toBeTruthy();
    // Sigue intentándolo.
    act(() => {
      vi.advanceTimersByTime(FOLLOW_POLL_MS);
    });
    expect(refresh.mock.calls.length).toBeGreaterThan(FOLLOW_SLOW_AFTER_MS / FOLLOW_POLL_MS);
  });
});

describe('UntrackedNotice: worker apagado', () => {
  const WORKER_DOWN_NOTICE =
    'El worker, que descarga los precios, no está en marcha: los datos llegarán en cuanto lo arranques.';
  const FOLLOW_TEXT = 'Añádelo a favoritos para seguirlo; tendrá datos en unos segundos.';
  const LOADING_TEXT =
    'Ya se está siguiendo. Esta página se actualiza sola en cuanto haya precios y gráficos.';

  function renderNotice(
    favorites: string[],
    worker: Parameters<typeof setupWorkerStatus>[0],
    instrument = untracked(),
  ) {
    const { store } = setupFavorites(favorites);
    const workerStatus = setupWorkerStatus(worker);
    renderWithFavorites(
      <WorkerStatusProvider store={workerStatus.store}>
        <UntrackedNotice instrument={instrument} />
      </WorkerStatusProvider>,
      store,
    );
    return { ...workerStatus, favorites: store };
  }

  /** Deja pasar la primera consulta a /health (la que se hace al montar). */
  const firstPoll = () =>
    act(async () => {
      await Promise.resolve();
    });

  describe('antes de seguirlo (con el botón)', () => {
    it('con el worker apagado no promete datos "en unos segundos": explica por qué no llegan', async () => {
      renderNotice([], 'down');
      await firstPoll();

      const note = screen.getByRole('note');
      expect(text(note)).toContain(WORKER_DOWN_NOTICE);
      expect(text(note)).toContain('Añádelo a favoritos para seguirlo.');
      expect(text(note)).not.toContain('tendrá datos en unos segundos');
      expect(screen.getByRole('button', { name: 'Seguir AAPL' })).toBeTruthy();
    });

    it.each(['up', 'unknown', undefined, 'offline'] as const)(
      'con el worker %s dice lo de siempre',
      async (worker) => {
        renderNotice([], worker);
        await firstPoll();

        const note = screen.getByRole('note');
        expect(text(note)).toContain(FOLLOW_TEXT);
        expect(text(note)).not.toContain('worker');
      },
    );

    it('el aviso cambia solo cuando se arranca (o se apaga) el worker', async () => {
      vi.useFakeTimers();
      const { setWorker } = renderNotice([], 'down');
      await firstPoll();
      expect(text(screen.getByRole('note'))).toContain(WORKER_DOWN_NOTICE);

      setWorker('up');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
      });
      expect(text(screen.getByRole('note'))).toContain(FOLLOW_TEXT);
      expect(text(screen.getByRole('note'))).not.toContain(WORKER_DOWN_NOTICE);

      setWorker('down');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
      });
      expect(text(screen.getByRole('note'))).toContain(WORKER_DOWN_NOTICE);
    });

    it('un ETF que se puede seguir también lo dice', async () => {
      renderNotice([], 'down', untracked({ symbol: 'SPY', name: 'SPDR', type: 'etf' }));
      await firstPoll();

      expect(text(screen.getByRole('note'))).toContain(WORKER_DOWN_NOTICE);
    });
  });

  describe('ya favorito, esperando datos ("Cargando sus datos…")', () => {
    it('con el worker apagado dice que no está en marcha, en lugar de "se actualiza sola"', async () => {
      renderNotice(['AAPL'], 'down');
      await firstPoll();

      const status = screen.getByRole('status');
      expect(text(status)).toContain(WORKER_DOWN_NOTICE);
      expect(text(status)).not.toContain(LOADING_TEXT);
    });

    it('con el worker apagado el título es «Sin datos todavía» y ya no figura como cargando', async () => {
      renderNotice(['AAPL'], 'down');
      await firstPoll();

      const status = screen.getByRole('status');
      expect(text(status)).toContain('Sin datos todavía');
      expect(text(status)).not.toContain('Cargando sus datos…');
      expect(status.getAttribute('aria-busy')).toBe('false');
    });

    it('con el worker apagado no repite el aviso de "tarda más de lo normal" (ya se sabe por qué)', async () => {
      vi.useFakeTimers();
      renderNotice(['AAPL'], 'down');
      await firstPoll();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(FOLLOW_SLOW_AFTER_MS);
      });

      expect(text(screen.getByRole('status'))).toContain(WORKER_DOWN_NOTICE);
      expect(screen.queryByText(/tardando más de lo normal/)).toBeNull();
    });

    it.each(['up', 'unknown', undefined, 'offline'] as const)(
      'con el worker %s dice lo de siempre',
      async (worker) => {
        renderNotice(['AAPL'], worker);
        await firstPoll();

        const status = screen.getByRole('status');
        expect(text(status)).toContain('Cargando sus datos…');
        expect(text(status)).toContain(LOADING_TEXT);
        expect(text(status)).not.toContain(WORKER_DOWN_NOTICE);
        expect(text(status)).not.toContain('Sin datos todavía');
        expect(status.getAttribute('aria-busy')).toBe('true');
      },
    );

    it('al arrancar el worker, en la siguiente consulta vuelve el texto de siempre', async () => {
      vi.useFakeTimers();
      const { setWorker } = renderNotice(['AAPL'], 'down');
      await firstPoll();
      expect(text(screen.getByRole('status'))).toContain(WORKER_DOWN_NOTICE);

      setWorker('up');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
      });

      expect(text(screen.getByRole('status'))).toContain('Cargando sus datos…');
      expect(text(screen.getByRole('status'))).not.toContain('Sin datos todavía');
      expect(text(screen.getByRole('status'))).toContain(LOADING_TEXT);
      expect(text(screen.getByRole('status'))).not.toContain(WORKER_DOWN_NOTICE);
    });

    it('sigue refrescando la ficha cada 3 s con el worker apagado (para cuando arranque)', async () => {
      vi.useFakeTimers();
      renderNotice(['AAPL'], 'down');
      await firstPoll();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(FOLLOW_POLL_MS * 2);
      });

      expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('al pulsar "Seguir" con el worker apagado, el aviso pasa a explicarlo', async () => {
      const { favorites } = renderNotice([], 'down');
      await firstPoll();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Seguir AAPL' }));
        await favorites.settled();
      });

      const status = screen.getByRole('status');
      expect(text(status)).toContain('Sin datos todavía');
      expect(text(status)).toContain(WORKER_DOWN_NOTICE);
    });
  });

  it('divisas y cripto (que el worker no sigue por configuración) no consultan /health', async () => {
    const { fetchHealth } = renderNotice([], 'down', makeForex({ tracked: false }));
    await firstPoll();

    expect(text(screen.getByRole('note'))).toContain('TRACKED_SYMBOLS');
    expect(text(screen.getByRole('note'))).not.toContain(WORKER_DOWN_NOTICE);
    expect(fetchHealth).not.toHaveBeenCalled();
  });

  it('sin proveedor del worker (los tests de siempre) todo queda como antes', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<UntrackedNotice instrument={untracked()} />, store);

    expect(text(screen.getByRole('status'))).toContain(LOADING_TEXT);
  });
});

describe('UntrackedNotice: divisas y cripto', () => {
  it.each([
    ['una divisa', makeForex({ tracked: false })],
    [
      'una cripto',
      makeInstrument({ symbol: 'BTC/USD', name: 'Bitcoin', type: 'crypto', tracked: false }),
    ],
  ])('%s: explica TRACKED_SYMBOLS y reiniciar el worker, sin botón', (_name, instrument) => {
    // Con proveedor de favoritos: aun así no se pueden marcar.
    const { store } = setupFavorites([]);
    renderWithFavorites(<UntrackedNotice instrument={instrument} />, store);

    const note = screen.getByRole('note');
    expect(text(note)).toContain(
      'Este instrumento no está en seguimiento: no hay cotizaciones ni velas.',
    );
    expect(text(note)).toContain(
      'Para seguirlo, añádelo a TRACKED_SYMBOLS en el .env y reinicia el worker.',
    );
    expect(note.querySelectorAll('code')).toHaveLength(2);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
