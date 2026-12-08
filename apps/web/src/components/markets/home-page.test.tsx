// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage, { metadata } from '@/app/page';
import { getMarketOverview } from '@/lib/api';
import { makePage } from '@/lib/news/test-fixtures';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import { SAMPLE_OVERVIEW } from './fixtures';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// El bloque de noticias es un componente de servidor asíncrono (con su propio test): aquí solo se
// comprueba dónde se monta y qué petición recibe.
vi.mock('@/components/news/news-blocks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/news/news-blocks')>();
  return {
    ...actual,
    MarketNewsBlock: (props: { request: Promise<unknown> }) => {
      newsRequests.push(props.request);
      return <div data-testid="home-news" />;
    },
  };
});
const newsRequests = vi.hoisted(() => [] as Promise<unknown>[]);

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

/** Como `respondWith`, y además `GET /news` con lo que devuelva `news` (por defecto, una página). */
function respondWithNews(news: () => Promise<Response>) {
  fetchMock.mockImplementation((input) => {
    const url = String(input);
    if (url.includes('/news')) return news();
    return Promise.resolve(
      Response.json(url.includes('/favorites') ? emptyFavorites : SAMPLE_OVERVIEW),
    );
  });
}

beforeEach(() => {
  newsRequests.length = 0;
  vi.stubGlobal('fetch', fetchMock);
  setRealtimeClient(new RealtimeClient({ createSocket: () => new FakeSocket() }));
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  setRealtimeClient(null);
});

/** Renderiza la página de servidor: se espera el componente asíncrono y se pinta su resultado. */
async function renderPage() {
  return render(await HomePage());
}

describe('página de la portada (/)', () => {
  it('tiene el título "Mercados"', () => {
    expect(metadata.title).toBe('Mercados');
  });

  it('pide la portada a la API sin caché y la pinta', async () => {
    respondWith(SAMPLE_OVERVIEW);

    await renderPage();

    // La página también pide los favoritos: se busca la petición de la portada.
    const [url, init] =
      fetchMock.mock.calls.find(([input]) => String(input).endsWith('/markets/overview')) ?? [];
    expect(String(url)).toBe('http://api.test/api/v1/markets/overview');
    expect(init?.cache).toBe('no-store');
    expect(screen.getByRole('heading', { level: 1, name: 'Mercados' })).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ya no muestra el contenido provisional "Próximamente"', async () => {
    respondWith(SAMPLE_OVERVIEW);

    await renderPage();

    expect(screen.queryByText('Próximamente')).toBeNull();
  });

  describe.each([
    [
      'la API responde con un error',
      () => Response.json({ statusCode: 500, message: 'Error interno' }, { status: 500 }),
    ],
    [
      'la API responde 503 con un cuerpo que no es JSON',
      () => new Response('<html>Bad gateway</html>', { status: 503 }),
    ],
    ['la API responde un 200 que no es JSON', () => new Response('no soy json', { status: 200 })],
  ])('cuando %s', (_name, respond) => {
    it('muestra un estado de error amable sin romper la página', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(respond()));

      await renderPage();

      const alert = screen.getByRole('alert');
      expect(
        within(alert).getByRole('heading', { name: 'No se pudieron cargar los mercados' }),
      ).toBeTruthy();
      expect(within(alert).getByRole('button', { name: 'Reintentar' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1, name: 'Mercados' })).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
    });
  });

  it('muestra el estado de error si no hay red', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar los mercados');
  });

  it('muestra el estado de error si falta NEXT_PUBLIC_API_URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');
    try {
      await renderPage();
    } finally {
      vi.unstubAllEnvs();
    }

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no esconde los errores que no son de la API (fallos de programación)', async () => {
    vi.mocked(getMarketOverview).mockRejectedValueOnce(new RangeError('bug'));

    // Solo una API caída se convierte en el estado de error; cualquier otro fallo debe llegar al
    // límite de errores de Next en lugar de pintarse como "no se pudieron cargar los mercados".
    await expect(HomePage()).rejects.toThrow('bug');
  });
});

describe('página de la portada: noticias', () => {
  it('pone el bloque de noticias justo después de los movers y antes de las tablas', async () => {
    respondWith(SAMPLE_OVERVIEW);

    await renderPage();

    const movers = screen.getByRole('region', { name: 'Los que más se mueven' });
    const news = screen.getByTestId('home-news');
    const firstTable = screen.getByRole('table', { name: 'Acciones' });
    expect(movers.compareDocumentPosition(news) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      news.compareDocumentPosition(firstTable) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('pide 6 titulares de Mercados (general) sin caché y se los pasa al bloque', async () => {
    respondWithNews(() => Promise.resolve(Response.json(makePage([3, 2, 1]))));

    await renderPage();

    const [url, init] =
      fetchMock.mock.calls.find(([input]) => String(input).includes('/news')) ?? [];
    expect(String(url)).toBe('http://api.test/api/v1/news?category=general&limit=6');
    expect(init?.cache).toBe('no-store');
    expect(await newsRequests[0]).toEqual(makePage([3, 2, 1]));
  });

  it('no espera a las noticias: la portada está lista aunque /news no responda', async () => {
    respondWithNews(() => new Promise(() => {}));

    await renderPage();

    expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
    expect(screen.getByTestId('home-news')).toBeTruthy();
  });

  it.each([
    ['la API responde con un error', () => Promise.resolve(Response.json({}, { status: 500 }))],
    ['no hay red', () => Promise.reject(new TypeError('fetch failed'))],
    ['responde algo que no es una página', () => Promise.resolve(Response.json({ hola: 1 }))],
  ])(
    'si falla /news (%s) la portada se pinta igual y el bloque recibe null',
    async (_name, news) => {
      respondWithNews(news);

      await renderPage();

      expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(await newsRequests[0]).toBeNull();
    },
  );

  it('si la portada falla no hay bloque de noticias', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(Response.json({}, { status: 500 })));

    await renderPage();

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByTestId('home-news')).toBeNull();
  });
});
