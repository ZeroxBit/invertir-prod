// @vitest-environment jsdom
import { serializeScreenerParams, type ScreenerQuery } from '@invertir/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getSavedScreens, getScreener } from '@/lib/api';
import { makeRow, makeSaved, makeScreenerResponse } from '@/lib/screener/test-fixtures';
import ScreenerPage, { metadata } from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getScreener: vi.fn(),
  getSavedScreens: vi.fn(),
}));

const getScreenerMock = vi.mocked(getScreener);
const getSavedMock = vi.mocked(getSavedScreens);

beforeEach(() => {
  getScreenerMock.mockReset();
  getSavedMock.mockReset();
  getScreenerMock.mockResolvedValue(
    makeScreenerResponse([makeRow('AAPL'), makeRow('MSFT')], { universe: 120 }),
  );
  getSavedMock.mockResolvedValue([]);
});

afterEach(cleanup);

async function renderPage(params: Record<string, string | string[] | undefined> = {}) {
  const element = await ScreenerPage({ searchParams: Promise.resolve(params) });
  return render(element as ReactElement);
}

/** La consulta con que la página pidió los datos, escrita como la URL. */
const requested = () =>
  serializeScreenerParams(getScreenerMock.mock.calls[0]?.[0] as ScreenerQuery);

describe('/screener', () => {
  it('tiene el título «Filtro de acciones» y ya no es el contenido provisional', async () => {
    await renderPage();

    expect(metadata.title).toBe('Filtro de acciones');
    expect(screen.getByRole('heading', { level: 1, name: 'Filtro de acciones' })).toBeTruthy();
    expect(screen.queryByText('Próximamente')).toBeNull();
  });

  it('explica el universo con el número de valores', async () => {
    await renderPage();

    expect(
      screen.getByText(
        'Filtra los 120 valores de los que la app tiene datos: los que sigues, tus favoritos, tus posiciones y alertas, y las acciones cuyas fichas abriste. Para ampliarlo, añade valores a favoritos.',
      ),
    ).toBeTruthy();
  });

  it('con un solo valor lo dice en singular y con miles usa separadores', async () => {
    getScreenerMock.mockResolvedValue(makeScreenerResponse([makeRow('AAPL')], { universe: 1 }));
    await renderPage();
    expect(screen.getByText(/^Filtra el único valor del que la app tiene datos: /)).toBeTruthy();
    cleanup();

    getScreenerMock.mockResolvedValue(makeScreenerResponse([makeRow('AAPL')], { universe: 1250 }));
    await renderPage();
    expect(screen.getByText(/^Filtra los 1,250 valores de los que/)).toBeTruthy();
  });

  it('pide la consulta y los filtros guardados al servidor, a la vez y sin caché', async () => {
    await renderPage();

    expect(getScreenerMock).toHaveBeenCalledTimes(1);
    expect(getScreenerMock).toHaveBeenCalledWith(
      expect.objectContaining({ sort: { field: 'marketCap', dir: 'desc' } }),
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(getSavedMock).toHaveBeenCalledTimes(1);
    expect(getSavedMock).toHaveBeenCalledWith(expect.objectContaining({ cache: 'no-store' }));
  });

  it('lee la URL con el analizador de shared: filtros, orden y vista', async () => {
    await renderPage({
      tipo: 'etf',
      bolsa: ['NYSE', 'NASDAQ'],
      cap_min: '10000',
      sma50: 'encima',
      ver: 'mios',
      orden: 'rsi',
      dir: 'asc',
      vista: 'tecnico',
    });

    expect(requested()).toBe(
      'tipo=etf&bolsa=NASDAQ&bolsa=NYSE&cap_min=10000&sma50=encima&ver=mios&orden=rsi&dir=asc&vista=tecnico',
    );
    // La vista decide las columnas (`getScreener` no la envía a la API: ver api/screener.test.ts).
    expect(screen.getByRole('columnheader', { name: /^RSI/ }).getAttribute('aria-sort')).toBe(
      'ascending',
    );
    expect(screen.getByRole('button', { name: /^Filtros \(5 activos\)/ })).toBeTruthy();
  });

  it('una industria con comas llega entera, y varias se leen como una lista', async () => {
    await renderPage({ industria: ['Hotels, Restaurants & Leisure', 'Software'] });

    expect(requested()).toBe(
      'industria=Hotels%2C%20Restaurants%20%26%20Leisure&industria=Software',
    );
  });

  it('los parámetros inválidos se ignoran sin romper la página', async () => {
    await renderPage({
      cap_min: 'abc',
      pe_max: '25',
      tipo: 'bono',
      zzz: '1',
      orden: 'raro',
      dir: ['asc', 'desc'],
    });

    expect(requested()).toBe('pe_max=25');
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
  });

  it('una URL sin parámetros pide la consulta por defecto y enseña la tabla', async () => {
    await renderPage();

    expect(requested()).toBe('');
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
  });

  it('si la API del filtro falla, no hay nota de universo y sale el error con «Reintentar»', async () => {
    getScreenerMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(screen.queryByText(/^Filtra /)).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el filtro');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Filtro de acciones' })).toBeTruthy();
  });

  it('si fallan los filtros guardados, la tabla sale igual y la lista ofrece reintentar', async () => {
    getSavedMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('No se pudieron cargar tus filtros guardados.')).toBeTruthy();
  });

  it('los filtros guardados que trae el servidor salen en «Mis filtros»', async () => {
    getSavedMock.mockResolvedValue([makeSaved(1, 'Grandes', 'cap_min=200000')]);
    await renderPage({ cap_min: '200000' });

    expect(screen.getByRole('link', { name: 'Grandes' }).getAttribute('aria-current')).toBe('true');
  });
});
