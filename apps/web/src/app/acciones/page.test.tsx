// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_OVERVIEW, makeSection } from '@/components/markets/fixtures';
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
    fetchMock.mockResolvedValue(Response.json(SAMPLE_OVERVIEW));
    await renderPage();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Acciones y ETF');
    expect(screen.queryByText('Próximamente')).toBeNull();
  });

  it('pide la portada a la API sin caché', async () => {
    fetchMock.mockResolvedValue(Response.json(SAMPLE_OVERVIEW));
    await renderPage();

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('http://api.test/api/v1/markets/overview');
    expect(init?.cache).toBe('no-store');
  });

  it('muestra una tabla por sección de índices, acciones y ETF, y deja fuera divisas y cripto', async () => {
    fetchMock.mockResolvedValue(Response.json(SAMPLE_OVERVIEW));
    await renderPage();

    expect(tables()).toEqual(['Índices (vía ETF)', 'Acciones', 'ETF irlandeses (UCITS)']);
    expect(screen.queryByRole('table', { name: 'Divisas' })).toBeNull();
    expect(screen.queryByRole('table', { name: 'Criptomonedas' })).toBeNull();
    expect(screen.queryByText('EUR/USD')).toBeNull();
    expect(screen.queryByText('BTC/USD')).toBeNull();
  });

  it('las filas enlazan a la ficha y llevan la cotización', async () => {
    fetchMock.mockResolvedValue(Response.json(SAMPLE_OVERVIEW));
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
    fetchMock.mockResolvedValue(Response.json(SAMPLE_OVERVIEW));
    await renderPage();

    expect(
      screen.getByText(
        'Solo se muestran los instrumentos en seguimiento. Usa el buscador para ver cualquier otro.',
      ),
    ).toBeTruthy();
  });

  it('incluye la sección de ETF de EE.UU. si la API la manda', async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        ...SAMPLE_OVERVIEW,
        sections: [
          ...SAMPLE_OVERVIEW.sections,
          makeSection('etfs', [SAMPLE_OVERVIEW.sections[0]!.items[0]!]),
        ],
      }),
    );
    await renderPage();

    expect(tables()).toContain('ETF de EE.UU.');
  });

  it('sin instrumentos seguidos de estas secciones muestra un estado vacío', async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        ...SAMPLE_OVERVIEW,
        sections: SAMPLE_OVERVIEW.sections.filter((s) => s.id === 'forex' || s.id === 'crypto'),
      }),
    );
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
