// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage, { metadata } from '@/app/page';
import { getMarketOverview } from '@/lib/api';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import { SAMPLE_OVERVIEW } from './fixtures';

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
