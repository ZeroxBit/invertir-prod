// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import { ApiError, getInstrument, getInstrumentNews } from '@/lib/api';
import { makePage } from '@/lib/news/test-fixtures';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import ResumenPage from './page';

class NotFoundError extends Error {}

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFoundError('NEXT_NOT_FOUND');
  },
}));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
  getInstrumentNews: vi.fn(),
}));

// El bloque de noticias es un componente de servidor asíncrono (con su propio test): aquí solo se
// comprueba dónde se monta, con qué datos y qué clases de rejilla lleva.
const newsBlocks = vi.hoisted(
  () => [] as { symbol: string; className?: string; request: Promise<unknown> }[],
);
vi.mock('@/components/news/news-blocks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/news/news-blocks')>()),
  InstrumentNewsBlock: (props: {
    symbol: string;
    className?: string;
    request: Promise<unknown>;
  }) => {
    newsBlocks.push(props);
    return <section data-testid="summary-news" className={props.className} />;
  },
}));

// Componente de servidor asíncrono (con su propio test): aquí solo se comprueba que se monta.
vi.mock('@/components/fundamentals/summary-rows', () => ({
  FundamentalSummaryRows: (props: { symbol: string; type: string }) => (
    <div data-testid="fundamental-rows" data-symbol={props.symbol} data-type={props.type} />
  ),
}));

// Componente de servidor asíncrono (con su propio test): aquí solo se comprueba que se monta.
vi.mock('@/components/calendar/next-earnings-row', () => ({
  NextEarningsRow: (props: { symbol: string; type: string }) => (
    <div data-testid="next-earnings" data-symbol={props.symbol} data-type={props.type} />
  ),
}));

vi.mock('@/components/chart', () => ({
  PriceChart: (props: Record<string, unknown>) => (
    <div data-testid="price-chart" data-props={JSON.stringify(props)} />
  ),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getInstrumentNewsMock = vi.mocked(getInstrumentNews);
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

async function renderPage(slug = 'AAPL') {
  return render((await ResumenPage(params(slug))) as ReactElement);
}

const chartProps = () =>
  JSON.parse(screen.getByTestId('price-chart').dataset.props ?? '{}') as Record<string, unknown>;
const labels = () => [...document.querySelectorAll('dt')].map((dt) => dt.textContent);

beforeEach(() => {
  getInstrumentMock.mockReset();
  getInstrumentMock.mockResolvedValue(makeInstrument());
  newsBlocks.length = 0;
  getInstrumentNewsMock.mockReset();
  getInstrumentNewsMock.mockResolvedValue({ ...makePage([2, 1]), symbol: 'AAPL' } as never);
  setRealtimeClient(new RealtimeClient({ createSocket: () => new FakeSocket() }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

describe('ResumenPage', () => {
  it('pide el instrumento sin caché', async () => {
    await renderPage();

    expect(getInstrumentMock).toHaveBeenCalledWith('AAPL', { cache: 'no-store' });
  });

  it('muestra el gráfico compacto con los datos del instrumento', async () => {
    await renderPage();

    expect(chartProps()).toEqual({
      symbol: 'AAPL',
      intraday: true,
      tracked: true,
      currency: 'USD',
      type: 'stock',
      height: 360,
      compact: true,
    });
  });

  it('enlaza al gráfico completo', async () => {
    await renderPage();

    expect(screen.getByRole('link', { name: 'Ver el gráfico completo' }).getAttribute('href')).toBe(
      '/instrumento/AAPL/grafico',
    );
  });

  it('muestra los datos clave', async () => {
    await renderPage();

    expect(screen.getByRole('region', { name: 'Datos clave' })).toBeTruthy();
    expect(labels()).toContain('Rango del día');
    expect(labels()).toContain('Rango de 52 semanas');
    expect(labels()).toContain('Volumen medio (30 sesiones)');
  });

  it('en una divisa oculta el volumen y el volumen medio', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderPage('EUR_USD');

    expect(getInstrumentMock).toHaveBeenCalledWith('EUR/USD', { cache: 'no-store' });
    expect(labels()).not.toContain('Volumen');
    expect(labels()).not.toContain('Volumen medio (30 sesiones)');
    expect(chartProps()).toMatchObject({ symbol: 'EUR/USD', type: 'forex' });
  });

  it('un instrumento sin seguimiento pasa tracked=false al gráfico y no tiene rango del día', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ tracked: false, quote: null, stats: null }),
    );
    await renderPage();

    expect(chartProps()).toMatchObject({ tracked: false });
    expect(labels()).not.toContain('Rango del día');
    expect(labels()).not.toContain('Rango de 52 semanas');
  });

  it('un slug inválido o una ficha inexistente dan 404', async () => {
    await expect(ResumenPage(params('no es un símbolo'))).rejects.toThrow(NotFoundError);
    getInstrumentMock.mockRejectedValue(new ApiError(404));
    await expect(ResumenPage(params('ZZZZ'))).rejects.toThrow(NotFoundError);
  });
});

describe('ResumenPage: fundamentales', () => {
  it('monta las filas de fundamentales con el símbolo y el tipo (dentro de los datos clave)', async () => {
    await renderPage();

    const rows = screen.getByTestId('fundamental-rows');
    expect(rows.dataset.symbol).toBe('AAPL');
    expect(rows.dataset.type).toBe('stock');
    expect(rows.closest('dl')).not.toBeNull();
  });

  it('también en un ETF (el componente decide que no pinta nada)', async () => {
    getInstrumentMock.mockResolvedValue(makeInstrument({ symbol: 'SPY', type: 'etf' }));
    await renderPage('SPY');

    expect(screen.getByTestId('fundamental-rows').dataset.type).toBe('etf');
  });
});

describe('ResumenPage: próximos resultados', () => {
  it('monta la fila con el símbolo y el tipo, dentro de los datos clave y tras los fundamentales', async () => {
    await renderPage();

    const row = screen.getByTestId('next-earnings');
    expect(row.dataset.symbol).toBe('AAPL');
    expect(row.dataset.type).toBe('stock');
    expect(row.closest('dl')).not.toBeNull();
    expect(
      screen.getByTestId('fundamental-rows').compareDocumentPosition(row) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('también en un ETF (el componente decide que no pinta nada)', async () => {
    getInstrumentMock.mockResolvedValue(makeInstrument({ symbol: 'SPY', type: 'etf' }));
    await renderPage('SPY');

    expect(screen.getByTestId('next-earnings').dataset.type).toBe('etf');
  });
});

describe('ResumenPage: noticias recientes', () => {
  it('pide 4 titulares del instrumento sin caché y se los pasa al bloque', async () => {
    await renderPage();

    expect(getInstrumentNewsMock).toHaveBeenCalledWith(
      'AAPL',
      { limit: 4 },
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(newsBlocks).toHaveLength(1);
    expect(newsBlocks[0]?.symbol).toBe('AAPL');
    expect(await newsBlocks[0]?.request).toEqual({ ...makePage([2, 1]), symbol: 'AAPL' });
  });

  it('en el móvil van DESPUÉS de los datos clave (el orden del DOM es el del móvil)', async () => {
    await renderPage();

    const chart = screen.getByRole('region', { name: 'Gráfico de precios' });
    const stats = screen.getByRole('region', { name: 'Datos clave' });
    const news = screen.getByTestId('summary-news');
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(chart, stats)).toBe(true);
    expect(follows(stats, news)).toBe(true);
  });

  it('en pantallas xl las noticias van en la columna izquierda bajo el gráfico y los datos ocupan la derecha entera', async () => {
    await renderPage();

    const grid = screen.getByRole('region', { name: 'Gráfico de precios' }).parentElement;
    expect(grid?.className).toContain('xl:grid-cols-[minmax(0,1fr)_26rem]');
    expect(grid?.className).toContain('xl:grid-rows-[auto_1fr]');
    expect(screen.getByRole('region', { name: 'Gráfico de precios' }).className).toContain(
      'xl:col-start-1 xl:row-start-1',
    );
    const statsColumn = screen.getByRole('region', { name: 'Datos clave' }).parentElement;
    expect(statsColumn?.className).toContain('xl:col-start-2 xl:row-span-2 xl:row-start-1');
    expect(screen.getByTestId('summary-news').className).toContain('xl:col-start-1 xl:row-start-2');
  });

  it('no espera a las noticias: la ficha se pinta aunque /news no responda', async () => {
    getInstrumentNewsMock.mockReturnValue(new Promise(() => {}));

    await renderPage();

    expect(screen.getByTestId('price-chart')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Datos clave' })).toBeTruthy();
  });

  it.each([
    [
      'la API responde con un error',
      () => getInstrumentNewsMock.mockRejectedValue(new ApiError(500)),
    ],
    ['no hay red', () => getInstrumentNewsMock.mockRejectedValue(new ApiError(0))],
    ['pasa algo inesperado', () => getInstrumentNewsMock.mockRejectedValue(new RangeError('bug'))],
  ])(
    'si falla /news (%s) el resumen se pinta igual y el bloque recibe null',
    async (_name, fail) => {
      fail();

      await renderPage();

      expect(screen.getByTestId('price-chart')).toBeTruthy();
      expect(await newsBlocks[0]?.request).toBeNull();
    },
  );

  it('en un par de divisas pide las noticias con el símbolo con barra', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderPage('EUR_USD');

    expect(getInstrumentNewsMock.mock.calls[0]?.[0]).toBe('EUR/USD');
  });

  it('con un slug inválido o una ficha inexistente no pide noticias', async () => {
    await expect(ResumenPage(params('no es un símbolo'))).rejects.toThrow(NotFoundError);

    expect(getInstrumentNewsMock).not.toHaveBeenCalled();
  });
});
