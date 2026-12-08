// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getInstrumentNews, getNews } from '@/lib/api';
import { makeLoadState, makePage } from '@/lib/news/test-fixtures';
import {
  InstrumentNewsBlock,
  MarketNewsBlock,
  requestHomeNews,
  requestSummaryNews,
} from './news-blocks';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getNews: vi.fn(),
  getInstrumentNews: vi.fn(),
}));

const getNewsMock = vi.mocked(getNews);
const getInstrumentNewsMock = vi.mocked(getInstrumentNews);

beforeEach(() => {
  getNewsMock.mockReset();
  getInstrumentNewsMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const BUSY = makeLoadState({ status: 'pending', refreshing: true, updatedAt: null });

async function renderHome(page: ReturnType<typeof makePage> | null) {
  return render((await MarketNewsBlock({ request: Promise.resolve(page) })) as ReactElement);
}

async function renderSummary(page: ReturnType<typeof makePage> | null) {
  return render(
    (await InstrumentNewsBlock({
      symbol: 'AAPL',
      request: Promise.resolve(page as never),
    })) as ReactElement,
  );
}

describe('requestHomeNews y requestSummaryNews', () => {
  it('la portada pide 6 titulares de la categoría general, sin caché y con poco tiempo de espera', async () => {
    getNewsMock.mockResolvedValue(makePage([1]));

    expect(await requestHomeNews()).toEqual(makePage([1]));
    expect(getNewsMock).toHaveBeenCalledWith(
      { category: 'general', limit: 6 },
      { cache: 'no-store', timeoutMs: 4_000 },
    );
  });

  it('el resumen pide 4 titulares del instrumento', async () => {
    getInstrumentNewsMock.mockResolvedValue(makePage([1]) as never);

    await requestSummaryNews('EUR/USD');

    expect(getInstrumentNewsMock).toHaveBeenCalledWith(
      'EUR/USD',
      { limit: 4 },
      { cache: 'no-store', timeoutMs: 4_000 },
    );
  });

  it.each([
    ['la API responde con un error', () => new ApiError(500)],
    ['no hay red', () => new ApiError(0)],
    ['pasa algo inesperado', () => new RangeError('bug')],
  ])('nunca rechaza: si %s, da null', async (_name, error) => {
    getNewsMock.mockRejectedValue(error());
    getInstrumentNewsMock.mockRejectedValue(error());

    await expect(requestHomeNews()).resolves.toBeNull();
    await expect(requestSummaryNews('AAPL')).resolves.toBeNull();
  });

  it('una respuesta que no es una página de noticias se descarta', async () => {
    getNewsMock.mockResolvedValue({ sections: [] } as never);

    await expect(requestHomeNews()).resolves.toBeNull();
  });
});

describe('MarketNewsBlock (portada)', () => {
  it('pinta "Noticias" con los titulares, el medio, la hora y el enlace a /noticias', async () => {
    await renderHome(makePage([6, 5, 4, 3, 2, 1]));

    const section = screen.getByRole('region', { name: 'Noticias' });
    expect(within(section).getByRole('heading', { level: 2, name: 'Noticias' })).toBeTruthy();
    expect(within(section).getAllByRole('listitem')).toHaveLength(6);
    expect(within(section).getAllByText('Reuters')).toHaveLength(6);
    expect(section.querySelectorAll('time')).toHaveLength(6);
    expect(
      within(section).getByRole('link', { name: 'Ver todas las noticias' }).getAttribute('href'),
    ).toBe('/noticias');
  });

  it('solo titulares: sin resumen', async () => {
    await renderHome(makePage([2, 1]));

    expect(screen.queryByText(/Summary of the story/)).toBeNull();
  });

  it('los titulares enlazan al original en otra pestaña', async () => {
    await renderHome(makePage([1]));

    const link = screen.getByRole('link', { name: /Headline 1/ });
    expect(link.getAttribute('href')).toBe('https://example.com/news/1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('en pantallas anchas va en dos columnas', async () => {
    await renderHome(makePage([6, 5, 4, 3, 2, 1]));

    expect(screen.getByRole('list').className).toContain('lg:grid-cols-2');
  });

  it('nunca muestra más de 6, aunque la lista crezca con las noticias nuevas', async () => {
    await renderHome(makePage([9, 8, 7, 6, 5, 4, 3, 2, 1]));

    expect(screen.getAllByRole('listitem')).toHaveLength(6);
  });

  it('si la petición falló no pinta nada (ni el título)', async () => {
    const { container } = await renderHome(null);

    expect(container.innerHTML).toBe('');
  });

  it('sin noticias y sin nada en marcha no aparece el bloque', async () => {
    const { container } = await renderHome(makePage([]));

    expect(container.innerHTML).toBe('');
  });

  it.each([
    ['unavailable', makeLoadState({ status: 'unavailable', message: 'Sin clave.' })],
    ['error', makeLoadState({ status: 'error', message: 'Falló.' })],
  ])('sin noticias y en estado %s tampoco aparece', async (_name, state) => {
    const { container } = await renderHome(makePage([], { state }));

    expect(container.innerHTML).toBe('');
  });

  it('sin noticias pero con una descarga en marcha: "Buscando noticias…" y se llena sola', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    getNewsMock.mockResolvedValue(makePage([2, 1]));
    await renderHome(makePage([], { state: BUSY }));

    expect(screen.getByRole('heading', { name: 'Noticias' })).toBeTruthy();
    expect(screen.getByText('Buscando noticias…')).toBeTruthy();

    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));

    expect(screen.queryByText('Buscando noticias…')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    // El sondeo pide los mismos 6 titulares de la categoría general.
    expect(getNewsMock).toHaveBeenCalledWith(
      { category: 'general', limit: 6, cursor: undefined },
      { signal: expect.any(AbortSignal) },
    );
  });

  it('si la descarga tarda más de 45 s sin noticias, el bloque desaparece', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    getNewsMock.mockResolvedValue(makePage([], { state: BUSY }));
    const { container } = await renderHome(makePage([], { state: BUSY }));

    await act(async () => void (await vi.advanceTimersByTimeAsync(45_000)));

    expect(container.innerHTML).toBe('');
  });
});

describe('InstrumentNewsBlock (resumen de la ficha)', () => {
  it('pinta "Noticias recientes" con 4 titulares sin resumen y el enlace a la pestaña', async () => {
    await renderSummary(makePage([4, 3, 2, 1]));

    const section = screen.getByRole('region', { name: 'Noticias recientes' });
    expect(within(section).getAllByRole('listitem')).toHaveLength(4);
    expect(within(section).queryByText(/Summary of the story/)).toBeNull();
    expect(
      within(section).getByRole('link', { name: 'Ver todas las noticias' }).getAttribute('href'),
    ).toBe('/instrumento/AAPL/noticias');
    expect(within(section).getAllByText('Reuters')).toHaveLength(4);
  });

  it('el enlace de un par con barra usa el slug', async () => {
    render(
      (await InstrumentNewsBlock({
        symbol: 'EUR/USD',
        request: Promise.resolve(makePage([1]) as never),
      })) as ReactElement,
    );

    expect(screen.getByRole('link', { name: 'Ver todas las noticias' }).getAttribute('href')).toBe(
      '/instrumento/EUR_USD/noticias',
    );
  });

  it('no es de dos columnas (va en la columna del gráfico)', async () => {
    await renderSummary(makePage([2, 1]));

    expect(screen.getByRole('list').className).not.toContain('grid-cols-2');
  });

  it('con la petición fallida o sin noticias ni descarga, no pinta nada', async () => {
    expect((await renderSummary(null)).container.innerHTML).toBe('');
    cleanup();
    expect((await renderSummary(makePage([]))).container.innerHTML).toBe('');
  });

  it('con una ficha recién abierta (sin noticias y descargando) espera con "Buscando noticias…"', async () => {
    await renderSummary(makePage([], { state: BUSY }));

    expect(screen.getByRole('region', { name: 'Noticias recientes' })).toBeTruthy();
    expect(screen.getByText('Buscando noticias…')).toBeTruthy();
  });
});
