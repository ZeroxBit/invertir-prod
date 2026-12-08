// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import { ApiError, getInstrument, getInstrumentNews } from '@/lib/api';
import { makeLoadState, makePage } from '@/lib/news/test-fixtures';
import NoticiasPage, { generateMetadata } from './page';

class NotFoundError extends Error {}

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFoundError('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
  getInstrumentNews: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getInstrumentNewsMock = vi.mocked(getInstrumentNews);
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

async function renderPage(slug = 'AAPL') {
  return render((await NoticiasPage(params(slug))) as ReactElement);
}

beforeEach(() => {
  getInstrumentMock.mockReset();
  getInstrumentMock.mockResolvedValue(makeInstrument());
  getInstrumentNewsMock.mockReset();
  getInstrumentNewsMock.mockResolvedValue({
    ...makePage([3, 2, 1], { scope: { kind: 'company', symbol: 'AAPL' } }),
    symbol: 'AAPL',
  } as never);
});

afterEach(cleanup);

describe('pestaña Noticias de la ficha', () => {
  it('el título de la pestaña lleva el símbolo', async () => {
    expect((await generateMetadata(params('AAPL'))).title).toBe('Noticias de AAPL');
    expect((await generateMetadata(params('EUR_USD'))).title).toBe('Noticias de EUR/USD');
    expect((await generateMetadata(params('no es un símbolo'))).title).toBe('Noticias');
  });

  it('pide la primera página del instrumento al servidor, sin caché, y la pinta', async () => {
    await renderPage();

    expect(getInstrumentNewsMock).toHaveBeenCalledWith(
      'AAPL',
      { limit: 20 },
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Noticias' })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Noticias: Finnhub y el medio de cada titular.')).toBeTruthy();
  });

  it.each([
    ['una acción', makeInstrument(), 'AAPL'],
    ['un ETF', makeInstrument({ symbol: 'SPY', type: 'etf' }), 'SPY'],
    ['una divisa', makeForex(), 'EUR_USD'],
    [
      'una cripto',
      makeInstrument({ symbol: 'BTC/USD', name: 'Bitcoin', type: 'crypto' }),
      'BTC_USD',
    ],
  ])('funciona con %s', async (_name, instrument, slug) => {
    getInstrumentMock.mockResolvedValue(instrument);
    await renderPage(slug);

    expect(getInstrumentNewsMock.mock.calls[0]?.[0]).toBe(instrument.symbol);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('un slug inválido o una ficha inexistente dan 404', async () => {
    await expect(NoticiasPage(params('no es un símbolo'))).rejects.toThrow(NotFoundError);
    getInstrumentMock.mockRejectedValue(new ApiError(404));
    await expect(NoticiasPage(params('ZZZZ'))).rejects.toThrow(NotFoundError);
  });

  it('company: nota breve de que algunas noticias solo mencionan el valor', async () => {
    await renderPage();

    expect(screen.getByText(/Algunas noticias solo mencionan a AAPL/)).toBeTruthy();
  });

  it('similar: dice de qué ETF son las noticias y enlaza a su ficha', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ symbol: 'CSPX.L', name: 'iShares Core S&P 500', type: 'etf' }),
    );
    getInstrumentNewsMock.mockResolvedValue({
      ...makePage([2, 1], { scope: { kind: 'similar', symbol: 'SPY', sameIndex: true } }),
      symbol: 'CSPX.L',
    } as never);
    await renderPage('CSPX.L');

    expect(screen.getByRole('note').textContent).toBe(
      'No hay noticias gratuitas de CSPX.L. Estas son las de SPY, un ETF de EE.UU. que sigue el mismo índice.',
    );
    expect(screen.getByRole('link', { name: 'SPY' }).getAttribute('href')).toBe('/instrumento/SPY');
  });

  it('sin noticias: "No hay noticias de X en los últimos 30 días."', async () => {
    getInstrumentNewsMock.mockResolvedValue({
      ...makePage([], { scope: { kind: 'company', symbol: 'AAPL' } }),
      symbol: 'AAPL',
    } as never);
    await renderPage();

    expect(screen.getByText('No hay noticias de AAPL en los últimos 30 días.')).toBeTruthy();
  });

  it('ficha recién abierta (sin noticias y descargando): "Buscando noticias…"', async () => {
    getInstrumentNewsMock.mockResolvedValue({
      ...makePage([], {
        state: makeLoadState({ status: 'pending', refreshing: true, updatedAt: null }),
        scope: { kind: 'company', symbol: 'AAPL' },
      }),
      symbol: 'AAPL',
    } as never);
    await renderPage();

    expect(screen.getByText('Buscando noticias…')).toBeTruthy();
  });

  it('si la API de noticias falla, la ficha sigue y se puede reintentar', async () => {
    getInstrumentNewsMock.mockRejectedValue(new ApiError(503));
    await renderPage();

    expect(screen.getByRole('heading', { level: 2, name: 'Noticias' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar las noticias');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });
});
