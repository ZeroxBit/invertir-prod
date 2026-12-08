// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import { ApiError, getInstrument } from '@/lib/api';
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
}));

// Componente de servidor asíncrono (con su propio test): aquí solo se comprueba que se monta.
vi.mock('@/components/fundamentals/summary-rows', () => ({
  FundamentalSummaryRows: (props: { symbol: string; type: string }) => (
    <div data-testid="fundamental-rows" data-symbol={props.symbol} data-type={props.type} />
  ),
}));

vi.mock('@/components/chart', () => ({
  PriceChart: (props: Record<string, unknown>) => (
    <div data-testid="price-chart" data-props={JSON.stringify(props)} />
  ),
}));

const getInstrumentMock = vi.mocked(getInstrument);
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
