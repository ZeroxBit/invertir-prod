// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getNews } from '@/lib/api';
import { makeLoadState, makeNews, makePage } from '@/lib/news/test-fixtures';
import NoticiasPage, { metadata } from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getNews: vi.fn(),
}));

const getNewsMock = vi.mocked(getNews);

async function renderPage(categoria?: string | string[]) {
  const element = await NoticiasPage({ searchParams: Promise.resolve({ categoria }) });
  return render(element as ReactElement);
}

const filters = () =>
  within(screen.getByRole('navigation', { name: 'Categoría de las noticias' })).getAllByRole(
    'link',
  );

beforeEach(() => {
  getNewsMock.mockReset();
  getNewsMock.mockResolvedValue(makePage([3, 2, 1]));
});

afterEach(cleanup);

describe('/noticias', () => {
  it('tiene título propio y ya no es el contenido provisional "Próximamente"', async () => {
    await renderPage();

    expect(metadata.title).toBe('Noticias');
    expect(screen.queryByText('Próximamente')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Noticias' })).toBeTruthy();
  });

  it('explica que los titulares son de medios internacionales, en inglés, y se abren en su web', async () => {
    await renderPage();

    expect(
      screen.getByText(
        'Los titulares son de medios internacionales, en inglés, y se abren en la web de cada medio.',
      ),
    ).toBeTruthy();
  });

  it('pide la primera página al servidor, sin caché, y la pinta', async () => {
    await renderPage();

    expect(getNewsMock).toHaveBeenCalledTimes(1);
    expect(getNewsMock).toHaveBeenCalledWith(
      { category: undefined, limit: 20 },
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(screen.getAllByRole('link', { name: /se abre en una pestaña nueva/ })).toHaveLength(3);
  });

  it('cita la fuente de las noticias', async () => {
    await renderPage();

    expect(screen.getByText(/Noticias: Finnhub y el medio de cada titular\./)).toBeTruthy();
  });

  it('tiene un filtro por enlaces: Todas, Generales, Cripto, Divisas y Fusiones', async () => {
    await renderPage();

    expect(filters().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Todas', '/noticias'],
      ['Generales', '/noticias?categoria=generales'],
      ['Cripto', '/noticias?categoria=cripto'],
      ['Divisas', '/noticias?categoria=divisas'],
      ['Fusiones', '/noticias?categoria=fusiones'],
    ]);
  });

  it('sin categoría, "Todas" es la activa y las noticias llevan su etiqueta', async () => {
    getNewsMock.mockResolvedValue({
      ...makePage([2, 1]),
      items: [makeNews(2, { category: 'crypto' }), makeNews(1, { category: 'forex' })],
    });
    await renderPage();

    expect(
      filters()
        .filter((l) => l.getAttribute('aria-current') === 'true')
        .map((l) => l.textContent),
    ).toEqual(['Todas']);
    expect(screen.getByText('Cripto', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('Divisas', { selector: 'span' })).toBeTruthy();
  });

  it.each([
    ['generales', 'general', 'Generales'],
    ['cripto', 'crypto', 'Cripto'],
    ['divisas', 'forex', 'Divisas'],
    ['fusiones', 'merger', 'Fusiones'],
  ])('?categoria=%s pide la categoría %s y marca "%s"', async (slug, category, label) => {
    await renderPage(slug);

    expect(getNewsMock).toHaveBeenCalledWith(
      { category, limit: 20 },
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(
      filters()
        .filter((link) => link.getAttribute('aria-current') === 'true')
        .map((link) => link.textContent),
    ).toEqual([label]);
  });

  it('en un filtro las noticias no llevan etiqueta de categoría', async () => {
    getNewsMock.mockResolvedValue({
      ...makePage([1]),
      items: [makeNews(1, { category: 'crypto' })],
    });
    await renderPage('cripto');

    // "Cripto" solo está en el enlace del filtro, no como etiqueta de la noticia.
    expect(screen.getAllByText('Cripto')).toHaveLength(1);
    expect(screen.queryByText('Cripto', { selector: 'span' })).toBeNull();
  });

  it.each(['todas', 'general', 'mercados', 'cualquier-cosa', '', ['xx', 'cripto']])(
    'un valor desconocido (%j) equivale a Todas',
    async (value) => {
      await renderPage(value);

      expect(getNewsMock).toHaveBeenCalledWith(
        { category: undefined, limit: 20 },
        expect.anything(),
      );
      expect(
        filters()
          .filter((l) => l.getAttribute('aria-current') === 'true')
          .map((l) => l.textContent),
      ).toEqual(['Todas']);
    },
  );

  it.each([
    ['generales', 'No hay noticias generales en los últimos 30 días.'],
    ['cripto', 'No hay noticias de cripto en los últimos 30 días.'],
    ['divisas', 'No hay noticias de divisas en los últimos 30 días.'],
    ['fusiones', 'No hay noticias de fusiones en los últimos 30 días.'],
  ])('sin noticias en ?categoria=%s dice «%s»', async (slug, text) => {
    getNewsMock.mockResolvedValue(makePage([]));
    await renderPage(slug);

    expect(screen.getByText(text)).toBeTruthy();
  });

  it('sin noticias en "Todas" no nombra ninguna categoría', async () => {
    getNewsMock.mockResolvedValue(makePage([]));
    await renderPage();

    expect(screen.getByText('No hay noticias en los últimos 30 días.')).toBeTruthy();
  });

  it('descargando: esqueleto y "Buscando noticias…"', async () => {
    getNewsMock.mockResolvedValue(
      makePage([], {
        state: makeLoadState({ status: 'loading', refreshing: true, updatedAt: null }),
      }),
    );
    await renderPage();

    expect(screen.getByText('Buscando noticias…')).toBeTruthy();
  });

  it.each([
    ['la API responde con un error', () => getNewsMock.mockRejectedValue(new ApiError(500))],
    ['la API no responde', () => getNewsMock.mockRejectedValue(new ApiError(0))],
    ['la respuesta no es una página', () => getNewsMock.mockResolvedValue({} as never)],
  ])('si %s, la página sigue y ofrece reintentar (no se rompe)', async (_name, fail) => {
    fail();
    await renderPage();

    expect(screen.getByRole('heading', { level: 1, name: 'Noticias' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar las noticias');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    expect(filters()).toHaveLength(5);
  });
});
