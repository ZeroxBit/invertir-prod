// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/components/markets/fixtures';
import { ApiError } from '@/lib/api';
import { FavoritesProvider } from '@/lib/favorites';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi, makeFavorite, makeFavoritesResponse } from '@/lib/favorites/test-utils';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import { WORKER_POLL_MS, WorkerStatusProvider } from '@/lib/worker-status';
import { setupWorkerStatus } from '@/lib/worker-status/test-utils';
import { FavoriteButton } from './favorite-button';
import { FavoritesSection } from './favorites-section';
import { renderWithFavorites, setupFavorites } from './test-helpers';

let socket: FakeSocket;

beforeEach(() => {
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  setRealtimeClient(null);
});

const table = () => screen.getByRole('table', { name: 'Mis favoritos' });
const symbolsInTable = () =>
  within(table())
    .getAllByRole('rowheader')
    .map((cell) => cell.querySelector('a')?.textContent);
const status = () => screen.getAllByRole('status').find((el) => el.classList.contains('sr-only'));

describe('FavoritesSection: lista', () => {
  it('muestra el título, el número de favoritos y una fila por favorito en su orden', () => {
    const { store } = setupFavorites(['MSFT', 'AAPL', 'GOOG']);
    renderWithFavorites(<FavoritesSection />, store);

    expect(screen.getByRole('heading', { level: 2, name: 'Mis favoritos' })).toBeTruthy();
    expect(screen.getByText('3 de 30')).toBeTruthy();
    expect(symbolsInTable()).toEqual(['MSFT', 'AAPL', 'GOOG']);
  });

  it('las filas son las de siempre: enlace a la ficha, nombre, precio, cambio, % y volumen', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<FavoritesSection />, store);

    const row = screen.getByRole('link', { name: 'AAPL' }).closest('tr') as HTMLElement;
    expect(within(row).getByRole('link', { name: 'AAPL' }).getAttribute('href')).toBe(
      '/instrumento/AAPL',
    );
    expect(within(row).getByText('AAPL Inc.')).toBeTruthy();
    expect(row.textContent).toContain('100.00');
    expect(row.textContent).toContain('Sube: +1.00');
    expect(row.textContent).toContain('Sube: +1.00%');
    expect(row.textContent).toContain('1\u00a0mil');
    expect(row.querySelector('svg[preserveAspectRatio]')).not.toBeNull();
  });

  it('tiene encabezados de columna con scope, también para la estrella y el orden', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<FavoritesSection />, store);

    const columns = within(table()).getAllByRole('columnheader');
    expect(columns.map((column) => column.textContent)).toEqual([
      'Favorito',
      'Símbolo',
      'Precio',
      'Cambio',
      'Cambio %',
      '30 sesiones',
      'Volumen',
      'Orden',
    ]);
    expect(columns.every((column) => column.getAttribute('scope') === 'col')).toBe(true);
  });

  it('cada fila lleva una estrella para quitarlo', async () => {
    const { api, store } = setupFavorites(['AAPL', 'MSFT']);
    renderWithFavorites(<FavoritesSection />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quitar AAPL de favoritos' }));
      await store.settled();
    });

    expect(symbolsInTable()).toEqual(['MSFT']);
    expect(api.callsOf('remove')).toEqual(['AAPL']);
  });

  it('los ETF irlandeses llevan su divisa y la insignia "Cierre diario"', () => {
    const { store } = setupFavorites([]);
    store.seed(
      makeFavoritesResponse([], {
        items: [
          makeFavorite('CSPX.L', {
            intraday: false,
            instrument: {
              symbol: 'CSPX.L',
              name: 'iShares Core S&P 500',
              exchange: 'LSE',
              type: 'etf',
              currency: 'GBX',
            },
            price: 61_531.5,
          }),
        ],
      }),
    );
    renderWithFavorites(<FavoritesSection />, store);

    const row = screen.getByRole('link', { name: 'CSPX.L' }).closest('tr') as HTMLElement;
    expect(within(row).getByText('Cierre diario')).toBeTruthy();
    expect(row.textContent).toContain('61,531.50\u00a0GBX');
  });

  it('las filas se actualizan en vivo con el tiempo real', async () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<FavoritesSection />, store);
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });

    await act(async () => {
      socket.receive(
        WS_EVENTS.quote,
        makeQuote('AAPL', {
          price: 123.45,
          change: -2,
          changePercent: -1.6,
          // Más reciente que la cotización con la que llegó el favorito (2026-12-02 15:00 UTC).
          updatedAt: '2026-12-02T16:00:00.000Z',
        }),
      );
    });

    const row = screen.getByRole('link', { name: 'AAPL' }).closest('tr') as HTMLElement;
    expect(row.textContent).toContain('123.45');
    expect(row.textContent).toContain('Baja: -1.60%');
  });

  it('sin proveedor de favoritos no pinta nada', () => {
    const { container } = render(<FavoritesSection />);

    expect(container.textContent).toBe('');
  });
});

describe('FavoritesSection: texto del intervalo de precios', () => {
  it('con 60 s o más dice "Precios cada N min"', () => {
    const { store } = setupFavorites(['AAPL'], { quoteIntervalSeconds: 180 });
    renderWithFavorites(<FavoritesSection />, store);

    expect(screen.getByText('Precios cada 3 min')).toBeTruthy();
  });

  it('con menos de 60 s dice "Precios en vivo"', () => {
    const { store } = setupFavorites(['AAPL'], { quoteIntervalSeconds: 30 });
    renderWithFavorites(<FavoritesSection />, store);

    expect(screen.getByText('Precios en vivo')).toBeTruthy();
    expect(screen.queryByText(/Precios cada/)).toBeNull();
  });

  it('sin intervalo conocido no dice nada', () => {
    const { store } = setupFavorites(['AAPL'], { quoteIntervalSeconds: null });
    renderWithFavorites(<FavoritesSection />, store);

    expect(screen.queryByText(/Precios cada/)).toBeNull();
    expect(screen.queryByText('Precios en vivo')).toBeNull();
  });

  it('va bajo el título de la sección', () => {
    const { store } = setupFavorites(['AAPL'], { quoteIntervalSeconds: 120 });
    renderWithFavorites(<FavoritesSection />, store);

    const header = screen.getByRole('heading', { name: 'Mis favoritos' }).parentElement;
    expect(within(header as HTMLElement).getByText('Precios cada 2 min')).toBeTruthy();
  });
});

describe('FavoritesSection: estado vacío', () => {
  it('explica cómo añadir favoritos, con la estrella como icono', () => {
    const { store } = setupFavorites([]);
    const { container } = renderWithFavorites(<FavoritesSection />, store);

    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain(
      'Aún no tienes favoritos. Pulsa la estrella en cualquier acción o ETF para añadirlo.',
    );
    expect(screen.getByText(/Aún no tienes favoritos/).querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('el estado vacío no oculta el resto de la sección: título y contador', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<FavoritesSection />, store);

    expect(screen.getByRole('heading', { name: 'Mis favoritos' })).toBeTruthy();
    expect(screen.getByText('0 de 30')).toBeTruthy();
  });

  it('al marcar el primero desaparece el estado vacío y sale la tabla', async () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(
      <>
        <FavoritesSection />
        <FavoriteButton symbol="AAPL" type="stock" item={makeItem('AAPL', 'stock')} />
      </>,
      store,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Añadir AAPL a favoritos' }));
      await store.settled();
    });

    expect(screen.queryByText(/Aún no tienes favoritos/)).toBeNull();
    expect(symbolsInTable()).toEqual(['AAPL']);
  });
});

describe('FavoritesSection: reordenar con Subir y Bajar', () => {
  it('cada fila tiene "Subir" y "Bajar" con el símbolo en el nombre', () => {
    const { store } = setupFavorites(['AAPL', 'MSFT']);
    renderWithFavorites(<FavoritesSection />, store);

    for (const symbol of ['AAPL', 'MSFT']) {
      expect(screen.getByRole('button', { name: `Subir ${symbol}` })).toBeTruthy();
      expect(screen.getByRole('button', { name: `Bajar ${symbol}` })).toBeTruthy();
    }
  });

  it('la primera fila no puede subir y la última no puede bajar', () => {
    const { store } = setupFavorites(['AAPL', 'MSFT', 'GOOG']);
    renderWithFavorites(<FavoritesSection />, store);

    const disabled = (name: string) =>
      (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
    expect(disabled('Subir AAPL')).toBe(true);
    expect(disabled('Bajar AAPL')).toBe(false);
    expect(disabled('Subir MSFT')).toBe(false);
    expect(disabled('Bajar MSFT')).toBe(false);
    expect(disabled('Subir GOOG')).toBe(false);
    expect(disabled('Bajar GOOG')).toBe(true);
  });

  it('con un solo favorito ninguno de los dos botones se puede usar', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<FavoritesSection />, store);

    expect((screen.getByRole('button', { name: 'Subir AAPL' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('button', { name: 'Bajar AAPL' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('"Bajar" mueve la fila al instante, guarda el orden y anuncia la nueva posición', async () => {
    const { api, store } = setupFavorites(['AAPL', 'MSFT', 'GOOG']);
    renderWithFavorites(<FavoritesSection />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bajar AAPL' }));
      await store.settled();
    });

    expect(symbolsInTable()).toEqual(['MSFT', 'AAPL', 'GOOG']);
    expect(api.callsOf('reorder')).toEqual([['MSFT', 'AAPL', 'GOOG']]);
    expect(status()?.textContent).toBe('AAPL movido a la posición 2 de 3');
  });

  it('"Subir" mueve la fila hacia arriba y anuncia la posición', async () => {
    const { store } = setupFavorites(['AAPL', 'MSFT', 'GOOG']);
    renderWithFavorites(<FavoritesSection />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Subir GOOG' }));
      await store.settled();
    });

    expect(symbolsInTable()).toEqual(['AAPL', 'GOOG', 'MSFT']);
    expect(status()?.textContent).toBe('GOOG movido a la posición 2 de 3');
  });

  it('el anuncio es una región de estado educada para lectores de pantalla', () => {
    const { store } = setupFavorites(['AAPL', 'MSFT']);
    renderWithFavorites(<FavoritesSection />, store);

    expect(status()?.getAttribute('aria-live')).toBe('polite');
  });

  it('tras mover, los extremos se actualizan (el que llega arriba ya no puede subir)', async () => {
    const { store } = setupFavorites(['AAPL', 'MSFT']);
    renderWithFavorites(<FavoritesSection />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Subir MSFT' }));
      await store.settled();
    });

    expect(symbolsInTable()).toEqual(['MSFT', 'AAPL']);
    expect((screen.getByRole('button', { name: 'Subir MSFT' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('button', { name: 'Bajar AAPL' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('el foco se queda en el mismo botón de la fila que se movió', async () => {
    const { store } = setupFavorites(['AAPL', 'MSFT', 'GOOG', 'NVDA']);
    renderWithFavorites(<FavoritesSection />, store);

    const down = screen.getByRole('button', { name: 'Bajar AAPL' });
    down.focus();
    await act(async () => {
      fireEvent.click(down);
      await store.settled();
    });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Bajar AAPL' }));
  });

  it('si la fila llega a un extremo el foco pasa al otro botón (el suyo quedó deshabilitado)', async () => {
    const { store } = setupFavorites(['AAPL', 'MSFT']);
    renderWithFavorites(<FavoritesSection />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bajar AAPL' }));
      await store.settled();
    });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Subir AAPL' }));
  });

  it('si guardar el orden falla, vuelve al anterior', async () => {
    const { api, store } = setupFavorites(['AAPL', 'MSFT']);
    api.failNext('reorder', new ApiError(500, { statusCode: 500, message: 'Fallo' }));
    renderWithFavorites(<FavoritesSection />, store);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bajar AAPL' }));
      await store.settled();
    });

    expect(symbolsInTable()).toEqual(['AAPL', 'MSFT']);
  });
});

describe('FavoritesSection: recién añadido, sin datos', () => {
  it('muestra "Cargando datos…" en lugar de guiones mientras no hay cotización', () => {
    const { store } = setupFavorites([]);
    store.seed(
      makeFavoritesResponse([], {
        items: [makeFavorite('AAPL'), makeFavorite('NVDA', { price: null })],
      }),
    );
    renderWithFavorites(<FavoritesSection />, store);

    const nvda = screen.getByRole('link', { name: 'NVDA' }).closest('tr') as HTMLElement;
    expect(within(nvda).getByText('Cargando datos…')).toBeTruthy();
    expect(nvda.textContent).not.toContain('—');
    const aapl = screen.getByRole('link', { name: 'AAPL' }).closest('tr') as HTMLElement;
    expect(within(aapl).queryByText('Cargando datos…')).toBeNull();
  });

  it('se resuelve solo cuando llega la primera cotización por tiempo real', async () => {
    const { store } = setupFavorites([]);
    store.seed(makeFavoritesResponse([], { items: [makeFavorite('NVDA', { price: null })] }));
    renderWithFavorites(<FavoritesSection />, store);
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });
    expect(screen.getByText('Cargando datos…')).toBeTruthy();

    await act(async () => {
      socket.receive(WS_EVENTS.quote, makeQuote('NVDA', { price: 480.25 }));
    });

    expect(screen.queryByText('Cargando datos…')).toBeNull();
    expect(screen.getByRole('link', { name: 'NVDA' }).closest('tr')?.textContent).toContain(
      '480.25',
    );
  });

  it('también se resuelve cuando el servidor trae datos en una consulta posterior (auto-refresco)', async () => {
    const { store } = setupFavorites([]);
    store.seed(makeFavoritesResponse([], { items: [makeFavorite('NVDA', { price: null })] }));
    renderWithFavorites(<FavoritesSection />, store);
    expect(screen.getByText('Cargando datos…')).toBeTruthy();

    await act(async () => {
      store.seed(makeFavoritesResponse([], { items: [makeFavorite('NVDA', { price: 480.25 })] }));
      await Promise.resolve();
    });

    expect(screen.queryByText('Cargando datos…')).toBeNull();
    expect(screen.getByRole('table', { name: 'Mis favoritos' }).textContent).toContain('480.25');
  });
});

describe('FavoritesSection: worker apagado', () => {
  const WORKER_DOWN_TEXT = 'Sin datos: worker apagado';
  const WORKER_DOWN_TITLE =
    'El worker, que descarga los precios, no está en marcha. Los datos llegarán en cuanto lo arranques.';

  /** Favoritos con AAPL (con precio) y NVDA (sin cotización) dentro del proveedor del worker. */
  function renderPending(worker: Parameters<typeof setupWorkerStatus>[0]) {
    const { store } = setupFavorites([]);
    store.seed(
      makeFavoritesResponse([], {
        items: [makeFavorite('AAPL'), makeFavorite('NVDA', { price: null })],
      }),
    );
    const workerStatus = setupWorkerStatus(worker);
    render(
      <WorkerStatusProvider store={workerStatus.store}>
        <FavoritesProvider store={store}>
          <FavoritesSection />
        </FavoritesProvider>
      </WorkerStatusProvider>,
    );
    return workerStatus;
  }

  const nvda = () => screen.getByRole('link', { name: 'NVDA' }).closest('tr') as HTMLElement;

  async function settleWorker() {
    await act(async () => {
      await Promise.resolve();
    });
  }

  it('con el worker apagado dice "Sin datos: worker apagado", con su explicación en el title', async () => {
    renderPending('down');
    await settleWorker();

    const message = within(nvda()).getByText(WORKER_DOWN_TEXT);
    expect(message.getAttribute('title')).toBe(WORKER_DOWN_TITLE);
    expect(within(nvda()).queryByText('Cargando datos…')).toBeNull();
    expect(nvda().textContent).not.toContain('—');
  });

  it('la fila que sí tiene cotización no cambia', async () => {
    renderPending('down');
    await settleWorker();

    const aapl = screen.getByRole('link', { name: 'AAPL' }).closest('tr') as HTMLElement;
    expect(within(aapl).queryByText(WORKER_DOWN_TEXT)).toBeNull();
    expect(aapl.textContent).toContain('100.00');
  });

  it.each(['up', 'unknown', undefined, 'offline'] as const)(
    'con el worker %s sigue diciendo "Cargando datos…"',
    async (worker) => {
      renderPending(worker);
      await settleWorker();

      expect(within(nvda()).getByText('Cargando datos…')).toBeTruthy();
      expect(screen.queryByText(WORKER_DOWN_TEXT)).toBeNull();
    },
  );

  it('al principio (antes de la primera consulta) dice "Cargando datos…" y luego cambia', async () => {
    renderPending('down');
    expect(within(nvda()).getByText('Cargando datos…')).toBeTruthy();

    await settleWorker();

    expect(within(nvda()).getByText(WORKER_DOWN_TEXT)).toBeTruthy();
  });

  it('al arrancar el worker, en la siguiente consulta vuelve solo a "Cargando datos…"', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { setWorker } = renderPending('down');
    await settleWorker();
    expect(within(nvda()).getByText(WORKER_DOWN_TEXT)).toBeTruthy();

    setWorker('up');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    });

    expect(within(nvda()).getByText('Cargando datos…')).toBeTruthy();
    expect(screen.queryByText(WORKER_DOWN_TEXT)).toBeNull();
  });

  it('y si se apaga con la fila esperando, cambia a "Sin datos: worker apagado"', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { setWorker } = renderPending('up');
    await settleWorker();
    expect(within(nvda()).getByText('Cargando datos…')).toBeTruthy();

    setWorker('down');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    });

    expect(within(nvda()).getByText(WORKER_DOWN_TEXT)).toBeTruthy();
  });

  it('cuando llega la cotización, la fila se resuelve aunque el worker figure apagado', async () => {
    renderPending('down');
    await settleWorker();
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
      socket.receive(WS_EVENTS.quote, makeQuote('NVDA', { price: 480.25 }));
    });

    expect(screen.queryByText(WORKER_DOWN_TEXT)).toBeNull();
    expect(nvda().textContent).toContain('480.25');
  });

  it('si no hay ninguna fila esperando datos, no se consulta /health', async () => {
    const { store } = setupFavorites(['AAPL']);
    const workerStatus = setupWorkerStatus('down');
    render(
      <WorkerStatusProvider store={workerStatus.store}>
        <FavoritesProvider store={store}>
          <FavoritesSection />
        </FavoritesProvider>
      </WorkerStatusProvider>,
    );
    await settleWorker();

    expect(workerStatus.fetchHealth).not.toHaveBeenCalled();
  });

  it('sin proveedor del worker (los tests de siempre) todo queda como antes', () => {
    const { store } = setupFavorites([]);
    store.seed(makeFavoritesResponse([], { items: [makeFavorite('NVDA', { price: null })] }));
    renderWithFavorites(<FavoritesSection />, store);

    expect(within(nvda()).getByText('Cargando datos…')).toBeTruthy();
  });
});

describe('FavoritesSection: carga y errores', () => {
  function unseededStore(api = new FakeFavoritesApi(['AAPL'])) {
    return { api, store: new FavoritesStore({ api, createChannel: () => null }) };
  }

  it('mientras se carga la lista dice "Cargando favoritos…"', () => {
    renderWithFavorites(<FavoritesSection />, unseededStore().store);

    expect(screen.getByText('Cargando favoritos…')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/Aún no tienes favoritos/)).toBeNull();
  });

  it('si el servidor no pudo pedirlos muestra un error pequeño, sin tapar el resto', () => {
    renderWithFavorites(
      <>
        <FavoritesSection loadFailed />
        <p>Resto de la portada</p>
      </>,
      unseededStore().store,
    );

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar tus favoritos.');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    expect(screen.getByText('Resto de la portada')).toBeTruthy();
    expect(screen.queryByText('Cargando favoritos…')).toBeNull();
  });

  it('si también falla en el cliente queda el error y "Reintentar" vuelve a pedirlos', async () => {
    const { api, store } = unseededStore();
    api.failNext('get', new ApiError(0, null, { kind: 'network' }));
    renderWithFavorites(<FavoritesSection loadFailed />, store);

    await act(async () => {
      store.start();
      await store.settled();
    });
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar tus favoritos.');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
      await store.settled();
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(symbolsInTable()).toEqual(['AAPL']);
  });

  it('si el servidor falló pero el cliente sí consigue la lista, se muestra sin error', async () => {
    const { store } = unseededStore();
    renderWithFavorites(<FavoritesSection loadFailed />, store);

    await act(async () => {
      store.start();
      await store.settled();
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(symbolsInTable()).toEqual(['AAPL']);
  });
});

describe('FavoritesSection: refleja al instante lo que se marca en otra parte', () => {
  it('marcar una estrella fuera de la sección añade la fila en cuanto se pulsa', async () => {
    const { api, store } = setupFavorites(['AAPL']);
    api.hold = true;
    render(
      <FavoritesProvider store={store}>
        <FavoritesSection />
        <FavoriteButton
          symbol="MSFT"
          type="stock"
          item={makeItem('MSFT', 'stock', { name: 'Microsoft' })}
        />
      </FavoritesProvider>,
    );
    expect(symbolsInTable()).toEqual(['AAPL']);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Añadir MSFT a favoritos' }));
    });

    // La API aún no respondió, pero la sección ya lo muestra.
    expect(symbolsInTable()).toEqual(['AAPL', 'MSFT']);
    expect(screen.getByText('2 de 30')).toBeTruthy();
    api.hold = false;
    await act(async () => {
      api.releaseNext();
      await store.settled();
    });
  });

  it('quitar desde fuera quita la fila al instante', async () => {
    const { store } = setupFavorites(['AAPL', 'MSFT']);
    render(
      <FavoritesProvider store={store}>
        <FavoritesSection />
        <FavoriteButton symbol="MSFT" type="stock" variant="action" />
      </FavoritesProvider>,
    );

    await act(async () => {
      // Hay dos botones de MSFT (la estrella de la fila y el botón con texto externo): se pulsa el externo.
      fireEvent.click(screen.getByRole('button', { name: 'En favoritos' }));
    });

    expect(symbolsInTable()).toEqual(['AAPL']);
    await act(() => store.settled());
  });
});
