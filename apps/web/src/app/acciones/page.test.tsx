// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_OVERVIEW, makeSection } from '@/components/markets/fixtures';
import { FavoritesProvider } from '@/lib/favorites';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi, makeFavoritesResponse } from '@/lib/favorites/test-utils';
import { getMarketOverview } from '@/lib/api';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import AccionesPage, { metadata } from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// Por defecto `getMarketOverview` es el real (que pide a `fetch`); un test puede hacerlo fallar.
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, getMarketOverview: vi.fn(actual.getMarketOverview) };
});

const fetchMock = vi.fn<typeof fetch>();

const emptyFavorites = { items: [], max: 30, quoteIntervalSeconds: null };

/**
 * Responde a cada petición con una respuesta nueva (el cuerpo solo se lee una vez): la portada
 * para `/markets/overview` y los favoritos para `/favorites`.
 */
function respondWith(overview: unknown, favorites: unknown = emptyFavorites) {
  fetchMock.mockImplementation((input) =>
    Promise.resolve(Response.json(String(input).includes('/favorites') ? favorites : overview)),
  );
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
  vi.restoreAllMocks();
});

async function renderPage() {
  return render(await AccionesPage());
}

const tables = () =>
  screen.getAllByRole('table').map((table) => table.querySelector('caption')?.textContent);

describe('lista /acciones', () => {
  it('tiene el título "Acciones y ETF" (ya no es "Próximamente")', async () => {
    expect(metadata.title).toBe('Acciones y ETF');
    respondWith(SAMPLE_OVERVIEW);
    await renderPage();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Acciones y ETF');
    expect(screen.queryByText('Próximamente')).toBeNull();
  });

  it('pide la portada a la API sin caché', async () => {
    respondWith(SAMPLE_OVERVIEW);
    await renderPage();

    // La página también pide los favoritos: se busca la petición de la portada.
    const [url, init] =
      fetchMock.mock.calls.find(([input]) => String(input).endsWith('/markets/overview')) ?? [];
    expect(String(url)).toBe('http://api.test/api/v1/markets/overview');
    expect(init?.cache).toBe('no-store');
  });

  it('muestra una tabla por sección de índices, acciones y ETF, y deja fuera divisas y cripto', async () => {
    respondWith(SAMPLE_OVERVIEW);
    await renderPage();

    expect(tables()).toEqual(['Índices (vía ETF)', 'Acciones', 'ETF irlandeses (UCITS)']);
    expect(screen.queryByRole('table', { name: 'Divisas' })).toBeNull();
    expect(screen.queryByRole('table', { name: 'Criptomonedas' })).toBeNull();
    expect(screen.queryByText('EUR/USD')).toBeNull();
    expect(screen.queryByText('BTC/USD')).toBeNull();
  });

  it('las filas enlazan a la ficha y llevan la cotización', async () => {
    respondWith(SAMPLE_OVERVIEW);
    await renderPage();

    const stocks = screen.getByRole('table', { name: 'Acciones' });
    expect(within(stocks).getByRole('link', { name: 'AAPL' }).getAttribute('href')).toBe(
      '/instrumento/AAPL',
    );
    expect(within(stocks).getByText('192.50').textContent ?? '').toBe('192.50');
    expect(
      within(screen.getByRole('table', { name: 'ETF irlandeses (UCITS)' })).getAllByText(
        'Cierre diario',
      ).length,
    ).toBe(2);
  });

  it('explica que solo se muestran los seguidos y que el buscador encuentra el resto', async () => {
    respondWith(SAMPLE_OVERVIEW);
    await renderPage();

    expect(
      screen.getByText(
        'Solo se muestran los instrumentos en seguimiento. Usa el buscador para ver cualquier otro.',
      ),
    ).toBeTruthy();
  });

  it('incluye la sección de ETF de EE.UU. si la API la manda', async () => {
    respondWith({
      ...SAMPLE_OVERVIEW,
      sections: [
        ...SAMPLE_OVERVIEW.sections,
        makeSection('etfs', [SAMPLE_OVERVIEW.sections[0]!.items[0]!]),
      ],
    });
    await renderPage();

    expect(tables()).toContain('ETF de EE.UU.');
  });

  it('sin instrumentos seguidos de estas secciones muestra un estado vacío', async () => {
    respondWith({
      ...SAMPLE_OVERVIEW,
      sections: SAMPLE_OVERVIEW.sections.filter((s) => s.id === 'forex' || s.id === 'crypto'),
    });
    await renderPage();

    expect(screen.getByText('Todavía no hay acciones ni ETF en seguimiento')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  describe.each([
    [
      'la API responde con un error',
      () => Response.json({ statusCode: 500, message: 'x' }, { status: 500 }),
    ],
    [
      'la API responde 503 con un cuerpo que no es JSON',
      () => new Response('<html>', { status: 503 }),
    ],
  ])('cuando %s', (_name, respond) => {
    it('muestra el estado de error con "Reintentar" sin romper la página', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(respond()));
      await renderPage();

      const alert = screen.getByRole('alert');
      expect(
        within(alert).getByRole('heading', { name: 'No se pudo cargar la lista' }),
      ).toBeTruthy();
      expect(within(alert).getByRole('button', { name: 'Reintentar' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1, name: 'Acciones y ETF' })).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
    });
  });

  it('con la API caída (sin red) también muestra el estado de error', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar la lista');
  });

  it('un error que no es de la API llega al límite de errores de Next', async () => {
    const failure = new TypeError('bug');
    vi.mocked(getMarketOverview).mockRejectedValueOnce(failure);

    await expect(AccionesPage()).rejects.toBe(failure);
  });
});

describe('lista /acciones: favoritos', () => {
  /** Pinta la página dentro del proveedor de favoritos (el almacén del cliente no responde). */
  async function renderWithProvider() {
    const api = new FakeFavoritesApi();
    api.hold = true;
    const store = new FavoritesStore({ api, createChannel: () => null });
    return render(<FavoritesProvider store={store}>{await AccionesPage()}</FavoritesProvider>);
  }

  it('las estrellas salen marcadas con los favoritos que trajo el servidor', async () => {
    respondWith(SAMPLE_OVERVIEW, makeFavoritesResponse(['AAPL']));
    await renderWithProvider();

    const acciones = within(screen.getByRole('table', { name: 'Acciones' }));
    expect(
      acciones
        .getByRole('button', { name: 'Quitar AAPL de favoritos' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      acciones
        .getByRole('button', { name: 'Añadir MSFT a favoritos' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('cada tabla lleva la columna de estrella a la izquierda', async () => {
    respondWith(SAMPLE_OVERVIEW);
    await renderWithProvider();

    for (const table of screen.getAllByRole('table')) {
      expect(within(table).getAllByRole('columnheader')[0]?.textContent).toBe('Favorito');
    }
  });

  it('si fallan los favoritos la lista sigue funcionando (las estrellas esperan al cliente)', async () => {
    fetchMock.mockImplementation((input) =>
      Promise.resolve(
        String(input).endsWith('/favorites')
          ? Response.json({ statusCode: 500, message: 'x' }, { status: 500 })
          : Response.json(SAMPLE_OVERVIEW),
      ),
    );
    await renderWithProvider();

    expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
