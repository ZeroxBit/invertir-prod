// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupFavorites } from '@/components/favorites/test-helpers';
import { FavoritesProvider } from '@/lib/favorites';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi, makeFavoritesResponse } from '@/lib/favorites/test-utils';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import { SAMPLE_OVERVIEW } from './fixtures';
import { MarketsOverview } from './markets-overview';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

beforeEach(() => {
  setRealtimeClient(new RealtimeClient({ createSocket: () => new FakeSocket() }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

function renderOverview(symbols: string[], favorites = makeFavoritesResponse(symbols)) {
  const setup = setupFavorites(symbols);
  const view = render(
    <FavoritesProvider store={setup.store}>
      <MarketsOverview overview={SAMPLE_OVERVIEW} favorites={favorites} />
    </FavoritesProvider>,
  );
  return { ...setup, ...view };
}

/** Tabla de una sección (no la de "Mis favoritos"). */
const section = (name: string) => screen.getByRole('table', { name });

describe('estrellas en las tablas de la portada', () => {
  it('las acciones y los ETF irlandeses llevan una columna estrecha de estrella a la izquierda', () => {
    renderOverview([]);

    for (const name of ['Acciones', 'ETF irlandeses (UCITS)']) {
      const header = within(section(name)).getAllByRole('columnheader')[0];
      expect(header?.textContent).toBe('Favorito');
      expect(header?.className).toContain('w-10');
    }
    const aapl = within(section('Acciones'))
      .getByRole('link', { name: 'AAPL' })
      .closest('tr') as HTMLElement;
    expect(aapl.firstElementChild?.tagName).toBe('TD');
    expect(
      within(aapl.firstElementChild as HTMLElement).getByRole('button', {
        name: 'Añadir AAPL a favoritos',
      }),
    ).toBeTruthy();
  });

  it('las divisas y las criptomonedas no llevan columna ni estrella', () => {
    renderOverview([]);

    for (const name of ['Divisas', 'Criptomonedas']) {
      expect(within(section(name)).queryByRole('columnheader', { name: 'Favorito' })).toBeNull();
      expect(within(section(name)).queryByRole('button')).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /EUR\/USD/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /BTC\/USD/ })).toBeNull();
  });

  it('los ETF irlandeses (tipo etf) también se pueden marcar', () => {
    renderOverview([]);

    expect(
      within(section('ETF irlandeses (UCITS)'))
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Añadir CSPX.L a favoritos', 'Añadir EQQQ.L a favoritos']);
  });

  it('la estrella sale marcada en los favoritos y vacía en el resto', () => {
    renderOverview(['AAPL']);

    const acciones = within(section('Acciones'));
    expect(
      acciones
        .getByRole('button', { name: 'Quitar AAPL de favoritos' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      acciones
        .getByRole('button', { name: 'Añadir MSFT a favoritos' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('las tarjetas de índices y los movers no llevan estrella', () => {
    renderOverview([]);

    const strip = screen.getByRole('region', { name: 'Índices (vía ETF)' });
    expect(within(strip).queryByRole('button')).toBeNull();
    const movers = screen.getByRole('region', { name: 'Los que más se mueven' });
    expect(within(movers).queryByRole('button')).toBeNull();
  });

  it('marcar una estrella añade el instrumento a "Mis favoritos" al instante', async () => {
    const { api, store } = renderOverview(['AAPL']);
    api.hold = true;
    const favoritesTable = () => screen.getByRole('table', { name: 'Mis favoritos' });
    expect(within(favoritesTable()).getAllByRole('rowheader')).toHaveLength(1);

    await act(async () => {
      fireEvent.click(
        within(section('Acciones')).getByRole('button', { name: 'Añadir MSFT a favoritos' }),
      );
    });

    expect(
      within(favoritesTable())
        .getAllByRole('rowheader')
        .map((cell) => cell.querySelector('a')?.textContent),
    ).toEqual(['AAPL', 'MSFT']);
    // La fila usa los datos que ya tenía la tabla (nombre, precio…), sin esperar a la API.
    const row = within(favoritesTable())
      .getByRole('link', { name: 'MSFT' })
      .closest('tr') as HTMLElement;
    expect(row.textContent).toContain('Microsoft Corporation');
    expect(row.textContent).toContain('410.10');
    expect(api.symbols).toEqual(['AAPL']);

    api.hold = false;
    await act(async () => {
      api.releaseNext();
      await store.settled();
    });
  });

  it('quitar una estrella de la tabla quita la fila de "Mis favoritos"', async () => {
    const { store } = renderOverview(['AAPL']);

    await act(async () => {
      fireEvent.click(
        within(section('Acciones')).getByRole('button', { name: 'Quitar AAPL de favoritos' }),
      );
      await store.settled();
    });

    expect(screen.queryByRole('table', { name: 'Mis favoritos' })).toBeNull();
    expect(screen.getByText(/Aún no tienes favoritos/)).toBeTruthy();
    expect(
      within(section('Acciones')).getByRole('button', { name: 'Añadir AAPL a favoritos' }),
    ).toBeTruthy();
  });

  it('las estrellas salen ya marcadas en el HTML del servidor (sin parpadeo)', () => {
    const { store } = setupFavorites([]);

    const html = renderToString(
      <FavoritesProvider store={store}>
        <MarketsOverview overview={SAMPLE_OVERVIEW} favorites={makeFavoritesResponse(['AAPL'])} />
      </FavoritesProvider>,
    );

    expect(html).toMatch(
      /aria-pressed="true"[^>]*aria-label="Quitar AAPL de favoritos"|aria-label="Quitar AAPL de favoritos"[^>]*aria-pressed="true"/,
    );
    expect(html).toContain('Quitar AAPL de favoritos');
    expect(html).toContain('Añadir MSFT a favoritos');
  });
});

describe('"Mis favoritos" en la portada', () => {
  it('es la primera sección, antes de los índices', () => {
    renderOverview(['AAPL']);

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([
      'Mis favoritos',
      'Índices (vía ETF)',
      'Los que más se mueven',
      'Acciones',
      'ETF irlandeses (UCITS)',
      'Divisas',
      'Criptomonedas',
    ]);
  });

  it('sin favoritos explica cómo añadirlos y el resto de la portada sigue igual', () => {
    renderOverview([]);

    expect(screen.getByText(/Aún no tienes favoritos/)).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
  });

  it('si el servidor no pudo pedir los favoritos, la sección muestra un error pequeño y la portada sigue funcionando', () => {
    // Sin datos del servidor y con el cliente todavía esperando a la API.
    const api = new FakeFavoritesApi();
    api.hold = true;
    const store = new FavoritesStore({ api, createChannel: () => null });
    render(
      <FavoritesProvider store={store}>
        <MarketsOverview overview={SAMPLE_OVERVIEW} favorites={null} />
      </FavoritesProvider>,
    );

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar tus favoritos.');
    expect(screen.getByRole('table', { name: 'Acciones' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Mercados' })).toBeTruthy();
  });

  it('con el máximo alcanzado las estrellas de lo que no es favorito van deshabilitadas', () => {
    const symbols = Array.from({ length: 30 }, (_, index) => `S${index}`);
    renderOverview(symbols);

    const star = within(section('Acciones')).getByRole('button', {
      name: 'Añadir MSFT a favoritos',
    }) as HTMLButtonElement;
    expect(star.disabled).toBe(true);
    expect(star.title).toBe('Máximo 30 favoritos');
  });
});
