// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeInstrument } from '@/components/instrument/test-fixtures';
import { ApiError, getInstrument } from '@/lib/api';
import GraficoPage, { generateMetadata } from './page';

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

vi.mock('@/components/chart', () => ({
  PriceChart: (props: Record<string, unknown>) => (
    <div data-testid="price-chart" data-props={JSON.stringify(props)} />
  ),
}));

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const getInstrumentMock = vi.mocked(getInstrument);

beforeEach(() => {
  getInstrumentMock.mockReset();
  getInstrumentMock.mockResolvedValue(makeInstrument());
});

afterEach(cleanup);

describe('metadata', () => {
  it('es "Gráfico de <símbolo>", con el símbolo canónico del slug', async () => {
    expect(await generateMetadata(params('AAPL'))).toEqual({ title: 'Gráfico de AAPL' });
    expect(await generateMetadata(params('eur_usd'))).toEqual({ title: 'Gráfico de EUR/USD' });
  });

  it('con un slug inválido, un título genérico; no pide nada a la API', async () => {
    expect(await generateMetadata(params('../x'))).toEqual({ title: 'Gráfico' });
    expect(getInstrumentMock).not.toHaveBeenCalled();
  });
});

describe('GraficoPage', () => {
  it('pide el instrumento sin caché y pinta solo el gráfico a 520 px (el título es del layout)', async () => {
    const page = await GraficoPage(params('AAPL'));
    expect(isValidElement(page)).toBe(true);
    render(page as ReactElement);

    expect(getInstrumentMock).toHaveBeenCalledWith('AAPL', { cache: 'no-store' });
    expect(screen.queryByRole('heading')).toBeNull();
    expect(JSON.parse(screen.getByTestId('price-chart').dataset.props ?? '{}')).toEqual({
      symbol: 'AAPL',
      intraday: true,
      tracked: true,
      currency: 'USD',
      type: 'stock',
      height: 520,
    });
  });

  it('convierte el slug de un par en su símbolo (EUR_USD → EUR/USD)', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ symbol: 'EUR/USD', name: 'Euro / Dólar', type: 'forex' }),
    );
    await GraficoPage(params('EUR_USD'));

    expect(getInstrumentMock).toHaveBeenCalledWith('EUR/USD', { cache: 'no-store' });
  });

  it('pasa intraday y tracked del instrumento (ETF irlandés, sin seguimiento)', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ symbol: 'CSPX.L', currency: 'GBX', intraday: false, tracked: false }),
    );
    render((await GraficoPage(params('CSPX.L'))) as ReactElement);

    expect(JSON.parse(screen.getByTestId('price-chart').dataset.props ?? '{}')).toMatchObject({
      symbol: 'CSPX.L',
      currency: 'GBX',
      intraday: false,
      tracked: false,
    });
  });

  it('un slug inválido da 404 sin llamar a la API', async () => {
    await expect(GraficoPage(params('no es un símbolo'))).rejects.toThrow(NotFoundError);
    expect(getInstrumentMock).not.toHaveBeenCalled();
  });

  it('si la API responde 404, la página da 404', async () => {
    getInstrumentMock.mockRejectedValue(new ApiError(404));

    await expect(GraficoPage(params('ZZZZ'))).rejects.toThrow(NotFoundError);
  });

  it('otros errores de la API no se disfrazan de 404: llegan al límite de error', async () => {
    const failure = new ApiError(0, null, { kind: 'network', message: 'No se pudo conectar' });
    getInstrumentMock.mockRejectedValue(failure);

    await expect(GraficoPage(params('AAPL'))).rejects.toBe(failure);
  });
});

describe('GraficoPage: comparar', () => {
  const props = () => JSON.parse(screen.getByTestId('price-chart').dataset.props ?? '{}');

  it('pasa ?comparar= al gráfico para hidratar con el mismo valor que el servidor', async () => {
    render(
      (await GraficoPage({
        params: Promise.resolve({ slug: 'AAPL' }),
        searchParams: Promise.resolve({ comparar: 'MSFT,SPY' }),
      })) as ReactElement,
    );

    expect(props().initialCompare).toBe('MSFT,SPY');
  });

  it('con varios parámetros toma el primero y sin él no pasa nada', async () => {
    const view = render(
      (await GraficoPage({
        params: Promise.resolve({ slug: 'AAPL' }),
        searchParams: Promise.resolve({ comparar: ['EUR_USD', 'SPY'] }),
      })) as ReactElement,
    );
    expect(props().initialCompare).toBe('EUR_USD');
    view.unmount();

    render(
      (await GraficoPage({
        params: Promise.resolve({ slug: 'AAPL' }),
        searchParams: Promise.resolve({}),
      })) as ReactElement,
    );
    expect(props().initialCompare).toBeUndefined();
  });
});
