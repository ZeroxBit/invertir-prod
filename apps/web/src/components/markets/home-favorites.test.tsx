// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage from '@/app/page';
import { FavoritesProvider } from '@/lib/favorites';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi, makeFavoritesResponse } from '@/lib/favorites/test-utils';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import { SAMPLE_OVERVIEW } from './fixtures';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const fetchMock = vi.fn<typeof fetch>();

/** Rutas de la API que usa la portada, con una respuesta nueva en cada llamada. */
function respond(routes: { overview?: () => Response; favorites?: () => Response }) {
  fetchMock.mockImplementation((input) => {
    const url = String(input);
    if (url.endsWith('/markets/overview')) {
      return Promise.resolve(routes.overview?.() ?? Response.json(SAMPLE_OVERVIEW));
    }
    if (url.endsWith('/favorites')) {
      return Promise.resolve(
        routes.favorites?.() ?? Response.json(makeFavoritesResponse(['AAPL', 'MSFT'])),
      );
    }
    return Promise.reject(new Error(`Petición inesperada: ${url}`));
  });
}

/**
 * Pinta la página dentro del proveedor de favoritos, como en el layout raíz. El almacén del
 * cliente tiene una API simulada que no responde, así que solo se ve lo que trajo el servidor.
 */
async function renderPage() {
  const api = new FakeFavoritesApi();
  api.hold = true;
  const store = new FavoritesStore({ api, createChannel: () => null });
  const view = render(<FavoritesProvider store={store}>{await HomePage()}</FavoritesProvider>);
  return { ...view, store };
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  setRealtimeClient(new RealtimeClient({ createSocket: () => new FakeSocket() }));
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  setRealtimeClient(null);
});

const favoritesTable = () => screen.getByRole('table', { name: 'Mis favoritos' });

describe('portada: favoritos pedidos en el servidor', () => {
  it('pide los favoritos, las noticias y la portada a la vez, sin caché', async () => {
    let finishOverview: () => void = () => {};
    fetchMock.mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/favorites')) {
        return Promise.resolve(Response.json(makeFavoritesResponse(['AAPL'])));
      }
      // Las noticias no son lo que se espera: con una respuesta que no es una página no se pintan.
      if (url.includes('/news')) return Promise.resolve(Response.json({}));
      // La portada tarda: lo demás ya debe haberse pedido sin esperar a que termine.
      return new Promise((resolve) => {
        finishOverview = () => resolve(Response.json(SAMPLE_OVERVIEW));
      });
    });

    const pending = HomePage();
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([input]) => String(input)).sort()).toEqual([
        'http://api.test/api/v1/favorites',
        'http://api.test/api/v1/markets/overview',
        'http://api.test/api/v1/news?category=general&limit=6',
      ]),
    );
    finishOverview();
    await pending;

    for (const [, init] of fetchMock.mock.calls) expect(init?.cache).toBe('no-store');
  });

  it('muestra "Mis favoritos" con lo que trajo el servidor, antes que los índices', async () => {
    respond({});
    await renderPage();

    expect(
      within(favoritesTable())
        .getAllByRole('rowheader')
        .map((cell) => cell.querySelector('a')?.textContent),
    ).toEqual(['AAPL', 'MSFT']);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(0, 2)).toEqual(['Mis favoritos', 'Índices (vía ETF)']);
    expect(screen.getByText('Precios cada 2 min')).toBeTruthy();
  });

  it('las estrellas de las tablas salen ya marcadas con esos favoritos', async () => {
    respond({});
    await renderPage();

    const acciones = within(screen.getByRole('table', { name: 'Acciones' }));
    expect(acciones.getByRole('button', { name: 'Quitar AAPL de favoritos' })).toBeTruthy();
    expect(acciones.getByRole('button', { name: 'Quitar MSFT de favoritos' })).toBeTruthy();
  });

  it('sin favoritos muestra el estado vacío', async () => {
    respond({ favorites: () => Response.json(makeFavoritesResponse([])) });
    await renderPage();

    expect(screen.getByText(/Aún no tienes favoritos/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Mis favoritos' })).toBeNull();
  });

  describe.each([
    [
      'la API responde con un error',
      () => Response.json({ statusCode: 500, message: 'x' }, { status: 500 }),
    ],
    ['la API responde algo que no es JSON', () => new Response('<html>', { status: 502 })],
    ['la API responde con otra forma (no son favoritos)', () => Response.json({ hola: 'mundo' })],
  ])('si falla al pedir los favoritos (%s)', (_name, failure) => {
    it('muestra un error pequeño en la sección y el resto de la portada sigue funcionando', async () => {
      respond({ favorites: failure });
      await renderPage();

      expect(screen.getByRole('alert').textContent).toContain(
        'No se pudieron cargar tus favoritos.',
      );
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1, name: 'Mercados' })).toBeTruthy();
      expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Índices (vía ETF)' })).toBeTruthy();
    });
  });

  it('si no hay red para los favoritos tampoco se rompe la portada', async () => {
    fetchMock.mockImplementation((input) =>
      String(input).endsWith('/favorites')
        ? Promise.reject(new TypeError('fetch failed'))
        : Promise.resolve(Response.json(SAMPLE_OVERVIEW)),
    );
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar tus favoritos.');
    expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
  });

  it('si falla la portada se muestra su error, con los favoritos o sin ellos', async () => {
    respond({ overview: () => Response.json({ statusCode: 500, message: 'x' }, { status: 500 }) });
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar los mercados');
    expect(screen.queryByRole('table')).toBeNull();
  });
});
