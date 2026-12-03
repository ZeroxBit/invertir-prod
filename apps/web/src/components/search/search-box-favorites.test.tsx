// @vitest-environment jsdom
import type { InstrumentSummary } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupFavorites } from '@/components/favorites/test-helpers';
import { FavoritesProvider } from '@/lib/favorites';
import { SearchBox } from './search-box';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));

const AAPL = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
} satisfies InstrumentSummary;
const AMZN = {
  symbol: 'AMZN',
  name: 'Amazon.com Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
} satisfies InstrumentSummary;
const EURUSD = {
  symbol: 'EUR/USD',
  name: 'Euro / Dólar',
  exchange: 'Forex',
  type: 'forex',
  currency: 'USD',
} satisfies InstrumentSummary;

beforeEach(() => {
  vi.useFakeTimers();
  searchInstruments.mockReset();
  searchInstruments.mockResolvedValue({ results: [AAPL, AMZN, EURUSD] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function searchWith(favorites: string[] | null) {
  const { store } = setupFavorites(favorites ?? []);
  render(
    favorites === null ? (
      <SearchBox />
    ) : (
      <FavoritesProvider store={store}>
        <SearchBox />
      </FavoritesProvider>
    ),
  );
  fireEvent.change(screen.getByRole('combobox', { name: 'Buscar instrumentos' }), {
    target: { value: 'a' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  return store;
}

const option = (symbol: string) =>
  screen
    .getAllByRole('option')
    .find((item) => item.getAttribute('aria-label')?.startsWith(`${symbol},`)) as HTMLElement;

describe('buscador: indicador de favoritos', () => {
  it('los favoritos llevan una estrella y "favorito" en el aria-label de la opción', async () => {
    await searchWith(['AAPL']);

    expect(option('AAPL').getAttribute('aria-label')).toBe(
      'AAPL, Apple Inc., NASDAQ, Acción, favorito',
    );
    expect(option('AAPL').querySelector('[data-favorite-indicator]')).not.toBeNull();
  });

  it('el resto de opciones no llevan estrella ni la palabra "favorito"', async () => {
    await searchWith(['AAPL']);

    for (const symbol of ['AMZN', 'EUR/USD']) {
      expect(option(symbol).getAttribute('aria-label')).not.toContain('favorito');
      expect(option(symbol).querySelector('[data-favorite-indicator]')).toBeNull();
    }
  });

  it('la estrella es solo un indicador: decorativa y sin botones dentro de las opciones', async () => {
    await searchWith(['AAPL', 'AMZN']);

    const indicator = option('AAPL').querySelector('[data-favorite-indicator]');
    expect(indicator?.getAttribute('aria-hidden')).toBe('true');
    for (const item of screen.getAllByRole('option')) {
      expect(within(item).queryByRole('button')).toBeNull();
      expect(item.querySelector('button, a, input')).toBeNull();
    }
  });

  it('sin favoritos ninguna opción lleva la estrella', async () => {
    await searchWith([]);

    expect(document.querySelectorAll('[data-favorite-indicator]')).toHaveLength(0);
  });

  it('sin proveedor de favoritos el buscador funciona igual, sin estrellas', async () => {
    await searchWith(null);

    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(document.querySelectorAll('[data-favorite-indicator]')).toHaveLength(0);
  });

  it('el indicador se actualiza al marcar o quitar un favorito mientras la lista está abierta', async () => {
    const store = await searchWith(['AAPL']);
    expect(option('AMZN').querySelector('[data-favorite-indicator]')).toBeNull();

    await act(async () => {
      store.toggle('AMZN');
      await store.settled();
    });

    expect(option('AMZN').getAttribute('aria-label')).toContain('favorito');
    expect(option('AMZN').querySelector('[data-favorite-indicator]')).not.toBeNull();
  });
});
