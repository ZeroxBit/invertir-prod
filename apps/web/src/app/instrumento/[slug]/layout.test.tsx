// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import { ApiError, getFavorites, getInstrument } from '@/lib/api';
import { FavoritesProvider } from '@/lib/favorites';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi, makeFavoritesResponse } from '@/lib/favorites/test-utils';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import { TITLE_TEMPLATE } from '@/lib/site';
import InstrumentLayout, { generateMetadata } from './layout';

class NotFoundError extends Error {}

const pathname = vi.hoisted(() => ({ current: '/instrumento/AAPL' }));
const refreshMock = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFoundError('NEXT_NOT_FOUND');
  },
  usePathname: () => pathname.current,
  useRouter: () => ({ refresh: refreshMock }),
}));

// El distintivo de precios simulados es un componente de servidor asíncrono (lee /health): no se
// pinta en jsdom. Su comportamiento se prueba aparte (market-data-badge.test.tsx).
vi.mock('@/components/market-data-badge', () => ({
  MarketDataBadge: () => <span data-testid="market-data-badge" />,
}));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
  getFavorites: vi.fn(),
}));

// "Crear alerta" pide a la API las alertas del instrumento: aquí es una API simulada.
vi.mock('@/lib/alerts/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts/api')>()),
  getAlerts: vi.fn(async () => ({
    items: [],
    max: 50,
    quoteIntervalSeconds: null,
    marketDataKind: null,
  })),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getFavoritesMock = vi.mocked(getFavorites);
const params = (slug: string) => Promise.resolve({ slug });

let socket: FakeSocket;

async function renderLayout(slug = 'AAPL') {
  const element = await InstrumentLayout({
    params: params(slug),
    children: <p>Contenido de la pestaña</p>,
  });
  return render(element as ReactElement);
}

beforeEach(() => {
  pathname.current = '/instrumento/AAPL';
  getInstrumentMock.mockReset();
  getInstrumentMock.mockResolvedValue(makeInstrument());
  getFavoritesMock.mockReset();
  getFavoritesMock.mockResolvedValue(makeFavoritesResponse([]));
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

describe('InstrumentLayout: 404 y errores', () => {
  it('un slug inválido da 404 sin llamar a la API', async () => {
    await expect(renderLayout('no es un símbolo')).rejects.toThrow(NotFoundError);
    await expect(renderLayout('../x')).rejects.toThrow(NotFoundError);
    expect(getInstrumentMock).not.toHaveBeenCalled();
  });

  it('si la API responde 404, da 404', async () => {
    getInstrumentMock.mockRejectedValue(new ApiError(404));

    await expect(renderLayout('ZZZZ')).rejects.toThrow(NotFoundError);
  });

  it('otros errores (API caída) no se disfrazan de 404: llegan al límite de errores', async () => {
    const failure = new ApiError(0, null, { kind: 'network', message: 'No se pudo conectar' });
    getInstrumentMock.mockRejectedValue(failure);

    await expect(renderLayout()).rejects.toBe(failure);
  });
});

describe('InstrumentLayout: cabecera', () => {
  it('pide el instrumento sin caché y pinta la cabecera, el precio en vivo y el contenido', async () => {
    await renderLayout();

    expect(getInstrumentMock).toHaveBeenCalledWith('AAPL', { cache: 'no-store' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AAPL');
    expect(screen.getByText('Apple Inc.')).toBeTruthy();
    expect(screen.getByTestId('live-price').textContent?.replaceAll('\u00a0', ' ')).toContain(
      'USD 353.20',
    );
    expect(screen.getByText('Contenido de la pestaña')).toBeTruthy();
  });

  it('un slug de un par se convierte en su símbolo (EUR_USD → EUR/USD)', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderLayout('eur_usd');

    expect(getInstrumentMock).toHaveBeenCalledWith('EUR/USD', { cache: 'no-store' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('EUR/USD');
  });

  it('las insignias: cierre diario, sin seguimiento y vía ETF', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ symbol: 'SPY', type: 'etf', intraday: false, tracked: false }),
    );
    await renderLayout('SPY');

    expect(screen.getByText('Cierre diario')).toBeTruthy();
    expect(screen.getByText('Sin seguimiento')).toBeTruthy();
    expect(screen.getByText('S&P 500 vía ETF')).toBeTruthy();
  });

  it('el precio se actualiza por WebSocket', async () => {
    await renderLayout();
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });

    act(() => {
      socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { price: 361.25, minutes: 5 }));
    });

    expect(screen.getByTestId('live-price').textContent?.replaceAll('\u00a0', ' ')).toContain(
      'USD 361.25',
    );
  });
});

describe('InstrumentLayout: seguimiento', () => {
  it('un instrumento seguido no lleva el aviso', async () => {
    await renderLayout();

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('sin proveedor de favoritos, uno no seguido muestra la explicación de TRACKED_SYMBOLS', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ tracked: false, quote: null, stats: null }),
    );
    await renderLayout();

    const note = screen.getByRole('note');
    expect(
      [...note.querySelectorAll('p')].map((p) => (p.textContent ?? '').replace(/\s+/g, ' ')),
    ).toEqual([
      'Este instrumento no está en seguimiento: no hay cotizaciones ni velas.',
      'Para seguirlo, añádelo a TRACKED_SYMBOLS en el .env y reinicia el worker.',
    ]);
    expect(screen.getByText('Sin cotización disponible')).toBeTruthy();
  });
});

describe('InstrumentLayout: pestañas', () => {
  const tabs = () => within(screen.getByRole('navigation', { name: 'Secciones de AAPL' }));

  it('en una acción: Resumen, Gráfico, Análisis técnico, Finanzas, Ratios, Resultados, Perfil, Noticias e Históricos', async () => {
    await renderLayout();

    expect(
      tabs()
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Resumen', '/instrumento/AAPL'],
      ['Gráfico', '/instrumento/AAPL/grafico'],
      ['Análisis técnico', '/instrumento/AAPL/tecnico'],
      ['Finanzas', '/instrumento/AAPL/finanzas'],
      ['Ratios', '/instrumento/AAPL/ratios'],
      ['Resultados', '/instrumento/AAPL/resultados'],
      ['Perfil', '/instrumento/AAPL/perfil'],
      ['Noticias', '/instrumento/AAPL/noticias'],
      ['Históricos', '/instrumento/AAPL/historicos'],
    ]);
  });

  it.each([
    [
      'un ETF',
      makeInstrument({ symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'etf' }),
      'SPY',
    ],
    ['una divisa', makeForex(), 'EUR/USD'],
    [
      'una cripto',
      makeInstrument({ symbol: 'BTC/USD', name: 'Bitcoin', type: 'crypto' }),
      'BTC/USD',
    ],
  ])(
    'en %s no salen las pestañas de fundamentales, pero sí Noticias',
    async (_name, instrument, symbol) => {
      getInstrumentMock.mockResolvedValue(instrument);
      await renderLayout(symbol.replace('/', '_'));

      const links = within(screen.getByRole('navigation', { name: `Secciones de ${symbol}` }))
        .getAllByRole('link')
        .map((link) => link.textContent);
      expect(links).toEqual(['Resumen', 'Gráfico', 'Análisis técnico', 'Noticias', 'Históricos']);
    },
  );

  it.each([
    ['/instrumento/AAPL', 'Resumen'],
    ['/instrumento/AAPL/grafico', 'Gráfico'],
    ['/instrumento/AAPL/tecnico', 'Análisis técnico'],
    ['/instrumento/AAPL/finanzas', 'Finanzas'],
    ['/instrumento/AAPL/ratios', 'Ratios'],
    ['/instrumento/AAPL/resultados', 'Resultados'],
    ['/instrumento/AAPL/perfil', 'Perfil'],
    ['/instrumento/AAPL/noticias', 'Noticias'],
    ['/instrumento/AAPL/historicos', 'Históricos'],
  ])('en %s la pestaña activa es %s (y solo esa)', async (path, label) => {
    pathname.current = path;
    await renderLayout();

    const current = tabs()
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual([label]);
  });

  it('las rutas de un par usan el slug (EUR_USD)', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderLayout('EUR_USD');

    const nav = within(screen.getByRole('navigation', { name: 'Secciones de EUR/USD' }));
    expect(nav.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/instrumento/EUR_USD',
      '/instrumento/EUR_USD/grafico',
      '/instrumento/EUR_USD/tecnico',
      '/instrumento/EUR_USD/noticias',
      '/instrumento/EUR_USD/historicos',
    ]);
  });
});

describe('generateMetadata', () => {
  it('el título por defecto es "AAPL · Apple Inc." y hay una descripción', async () => {
    const metadata = await generateMetadata({ params: params('AAPL') });

    expect(metadata.title).toMatchObject({ default: 'AAPL · Apple Inc.' });
    expect(metadata.description).toBe(
      'Apple Inc. (AAPL) en NASDAQ: cotización en vivo, gráfico y datos históricos.',
    );
  });

  it('lleva la plantilla del sitio: las pestañas (Gráfico, Noticias…) terminan en " · Invertir Pro"', async () => {
    const { title } = await generateMetadata({ params: params('AAPL') });

    // Un `title` de texto cortaba la plantilla del layout raíz para las pestañas hijas. El título real
    // de cada una se comprobó con el HTML de un build (ver `lib/site.ts`).
    expect(title).toEqual({
      default: 'AAPL · Apple Inc.',
      template: TITLE_TEMPLATE,
    });
    expect(TITLE_TEMPLATE).toBe('%s · Invertir Pro');
    expect(typeof title).not.toBe('string');
  });

  it('con un slug inválido o inexistente da 404 como el layout', async () => {
    await expect(generateMetadata({ params: params('../x') })).rejects.toThrow(NotFoundError);
    getInstrumentMock.mockRejectedValue(new ApiError(404));
    await expect(generateMetadata({ params: params('ZZZZ') })).rejects.toThrow(NotFoundError);
  });
});

describe('InstrumentLayout: favoritos', () => {
  /** Pinta la ficha dentro del proveedor de favoritos (el almacén del cliente no responde). */
  async function renderWithFavorites(slug = 'AAPL') {
    const api = new FakeFavoritesApi();
    api.hold = true;
    const store = new FavoritesStore({ api, createChannel: () => null });
    const element = await InstrumentLayout({
      params: params(slug),
      children: <p>Contenido de la pestaña</p>,
    });
    return render(<FavoritesProvider store={store}>{element as ReactElement}</FavoritesProvider>);
  }

  const header = () => screen.getByRole('heading', { level: 1 }).closest('header') as HTMLElement;

  it('pide los favoritos a la vez que el instrumento, sin caché', async () => {
    await renderWithFavorites();

    expect(getFavoritesMock).toHaveBeenCalledTimes(1);
    expect(getFavoritesMock).toHaveBeenCalledWith({ cache: 'no-store', timeoutMs: 3000 });
  });

  it('la cabecera lleva «Añadir a favoritos» como primer botón de las acciones, sin marcar si no es favorito', async () => {
    await renderWithFavorites();

    const favorite = within(header()).getByRole('button', { name: 'Añadir a favoritos' });
    expect(favorite.getAttribute('aria-pressed')).toBe('false');
    // En la fila de acciones (no junto al título) y la primera.
    const actions = screen.getByTestId('instrument-actions');
    expect(actions.firstElementChild?.contains(favorite)).toBe(true);
    expect(screen.getByRole('heading', { level: 1 }).closest('div')?.contains(favorite)).toBe(
      false,
    );
  });

  it('sale ya marcada si el servidor dice que es favorito (sin parpadeo de vacía a llena)', async () => {
    getFavoritesMock.mockResolvedValue(makeFavoritesResponse(['AAPL']));
    await renderWithFavorites();

    const star = within(header()).getByRole('button', { name: 'En favoritos' });
    expect(star.getAttribute('aria-pressed')).toBe('true');
    expect((star as HTMLButtonElement).disabled).toBe(false);
  });

  it('en una divisa no hay botón de favoritos', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderWithFavorites('EUR_USD');

    expect(within(header()).queryByRole('button', { name: /favoritos/ })).toBeNull();
  });

  it('un ETF sí se puede marcar', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'etf' }),
    );
    await renderWithFavorites('SPY');

    expect(within(header()).getByRole('button', { name: 'Añadir a favoritos' })).toBeTruthy();
  });

  it('si la API de favoritos falla, la ficha se muestra igual', async () => {
    getFavoritesMock.mockRejectedValue(new ApiError(500));
    await renderWithFavorites();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AAPL');
    expect(screen.getByText('Contenido de la pestaña')).toBeTruthy();
  });

  it('una respuesta de favoritos con otra forma se ignora', async () => {
    getFavoritesMock.mockResolvedValue({ hola: 'mundo' } as never);
    await renderWithFavorites();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AAPL');
  });

  it('un instrumento sin seguimiento con una cotización vieja la presenta como guardada', async () => {
    getInstrumentMock.mockResolvedValue(makeInstrument({ tracked: false }));
    await renderWithFavorites();

    expect(screen.getByTestId('saved-quote').textContent).toBe('Última cotización guardada');
    expect(screen.getByTestId('live-price').textContent?.replaceAll('\u00a0', ' ')).toContain(
      'USD 353.20',
    );
  });

  it('el aviso de una acción sin seguimiento ofrece seguirla con un botón, sin hablar de TRACKED_SYMBOLS', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ tracked: false, quote: null, stats: null }),
    );
    await renderWithFavorites();

    const note = screen.getByRole('note');
    expect(
      [...note.querySelectorAll('p')].map((p) => (p.textContent ?? '').replace(/\s+/g, ' ')),
    ).toEqual([
      'Este instrumento no está en seguimiento: sus precios y gráficos no se actualizan.',
      'Añádelo a favoritos para seguirlo; tendrá datos en unos segundos.',
    ]);
    expect(within(note).getByRole('button', { name: 'Seguir AAPL' })).toBeTruthy();
    expect(note.textContent).not.toContain('TRACKED_SYMBOLS');
  });

  it('una divisa sin seguimiento sigue con la explicación de TRACKED_SYMBOLS', async () => {
    getInstrumentMock.mockResolvedValue(makeForex({ tracked: false, quote: null, stats: null }));
    await renderWithFavorites('EUR_USD');

    const note = screen.getByRole('note');
    expect(note.textContent).toContain('TRACKED_SYMBOLS');
    expect(within(note).queryByRole('button')).toBeNull();
  });

  it('un instrumento seguido no tiene botón de seguir ni aviso', async () => {
    await renderWithFavorites();

    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Seguir AAPL' })).toBeNull();
  });

  it('sin seguimiento sigue pudiéndose marcar (al marcarlo el worker lo empieza a seguir)', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ tracked: false, quote: null, stats: null }),
    );
    await renderWithFavorites();

    expect(within(header()).getByRole('button', { name: 'Añadir a favoritos' })).toBeTruthy();
  });
});
