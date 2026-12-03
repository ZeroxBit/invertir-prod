// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeItem } from '@/components/markets/fixtures';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi } from '@/lib/favorites/test-utils';
import { FavoriteButton } from './favorite-button';
import { renderWithFavorites, setupFavorites } from './test-helpers';

afterEach(cleanup);

const button = (name: RegExp | string) => screen.getByRole('button', { name });

describe('FavoriteButton: accesibilidad', () => {
  it('sin marcar: aria-pressed="false" y "Añadir AAPL a favoritos"', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    const star = button('Añadir AAPL a favoritos');
    expect(star.getAttribute('aria-pressed')).toBe('false');
    expect(star.getAttribute('type')).toBe('button');
    expect((star as HTMLButtonElement).disabled).toBe(false);
  });

  it('marcado: aria-pressed="true" y "Quitar AAPL de favoritos"', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    const star = button('Quitar AAPL de favoritos');
    expect(star.getAttribute('aria-pressed')).toBe('true');
  });

  it('la estrella es decorativa y se rellena solo en los favoritos', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(
      <>
        <FavoriteButton symbol="AAPL" type="stock" />
        <FavoriteButton symbol="MSFT" type="stock" />
      </>,
      store,
    );

    const filled = button('Quitar AAPL de favoritos').querySelector('svg');
    const empty = button('Añadir MSFT a favoritos').querySelector('svg');
    expect(filled?.getAttribute('aria-hidden')).toBe('true');
    expect(filled?.getAttribute('fill')).toBe('currentColor');
    expect(empty?.getAttribute('fill')).toBe('none');
  });

  it('usa el color de acento: apagado en vacío y de acento si es favorito', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(
      <>
        <FavoriteButton symbol="AAPL" type="stock" />
        <FavoriteButton symbol="MSFT" type="stock" />
      </>,
      store,
    );

    expect(button('Quitar AAPL de favoritos').className).toContain('text-accent');
    expect(button('Añadir MSFT a favoritos').className).toContain('text-muted-foreground');
  });

  it('el área táctil es de 32 px en tablas y de 40 px en la cabecera de la ficha', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(
      <>
        <FavoriteButton symbol="AAPL" type="stock" />
        <FavoriteButton symbol="MSFT" type="stock" size="md" />
      </>,
      store,
    );

    expect(button('Añadir AAPL a favoritos').className).toContain('size-8');
    expect(button('Añadir MSFT a favoritos').className).toContain('size-10');
  });
});

describe('FavoriteButton: marcar y quitar', () => {
  it('al pulsar marca al instante y guarda en la API', async () => {
    const { api, store } = setupFavorites([]);
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    await act(async () => {
      fireEvent.click(button('Añadir AAPL a favoritos'));
      await store.settled();
    });

    expect(button('Quitar AAPL de favoritos').getAttribute('aria-pressed')).toBe('true');
    expect(api.callsOf('add')).toEqual(['AAPL']);
  });

  it('el cambio se ve antes de que responda la API', async () => {
    const { api, store } = setupFavorites([]);
    api.hold = true;
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    await act(async () => {
      fireEvent.click(button('Añadir AAPL a favoritos'));
    });

    expect(button('Quitar AAPL de favoritos').getAttribute('aria-pressed')).toBe('true');
    expect(api.symbols).toEqual([]);

    api.hold = false;
    await act(async () => {
      api.releaseNext();
      await store.settled();
    });
  });

  it('pasa los datos del instrumento para que aparezca en "Mis favoritos" sin esperar', async () => {
    const { api, store } = setupFavorites([]);
    api.hold = true;
    renderWithFavorites(
      <FavoriteButton
        symbol="MSFT"
        type="stock"
        item={makeItem('MSFT', 'stock', { name: 'Microsoft' })}
      />,
      store,
    );

    await act(async () => {
      fireEvent.click(button('Añadir MSFT a favoritos'));
    });

    expect(store.getSnapshot().items.map((item) => item.instrument.name)).toEqual(['Microsoft']);
    api.hold = false;
    await act(async () => {
      api.releaseNext();
      await store.settled();
    });
  });

  it('pulsar un favorito lo quita', async () => {
    const { api, store } = setupFavorites(['AAPL']);
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    await act(async () => {
      fireEvent.click(button('Quitar AAPL de favoritos'));
      await store.settled();
    });

    expect(button('Añadir AAPL a favoritos').getAttribute('aria-pressed')).toBe('false');
    expect(api.callsOf('remove')).toEqual(['AAPL']);
  });

  it('si la API falla, la estrella vuelve a su estado', async () => {
    const { api, store } = setupFavorites([]);
    api.failNext('add', new Error('boom'));
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    await act(async () => {
      fireEvent.click(button('Añadir AAPL a favoritos'));
      await store.settled();
    });

    expect(button('Añadir AAPL a favoritos').getAttribute('aria-pressed')).toBe('false');
  });

  it('dos botones del mismo símbolo (ficha y tabla) se mantienen iguales', async () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(
      <>
        <FavoriteButton symbol="AAPL" type="stock" />
        <FavoriteButton symbol="AAPL" type="stock" size="md" />
      </>,
      store,
    );

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button')[0] as HTMLElement);
      await store.settled();
    });

    expect(screen.getAllByRole('button').map((star) => star.getAttribute('aria-pressed'))).toEqual([
      'true',
      'true',
    ]);
  });
});

describe('FavoriteButton: máximo de favoritos', () => {
  const full = Array.from({ length: 30 }, (_, index) => `S${index}`);

  it('al llegar al máximo, lo que no es favorito va deshabilitado y explica "Máximo 30 favoritos"', () => {
    const { store } = setupFavorites(full);
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" size="md" />, store);

    const star = button('Añadir AAPL a favoritos') as HTMLButtonElement;
    expect(star.disabled).toBe(true);
    expect(star.title).toBe('Máximo 30 favoritos');
    expect(screen.getByText('Máximo 30 favoritos').className).not.toContain('sr-only');
    expect(star.getAttribute('aria-describedby')).toBe(
      screen.getByText('Máximo 30 favoritos').getAttribute('id'),
    );
  });

  it('en tablas (tamaño compacto) el texto queda para lectores de pantalla', () => {
    const { store } = setupFavorites(full);
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    expect((button('Añadir AAPL a favoritos') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Máximo 30 favoritos').className).toContain('sr-only');
  });

  it('un favorito sigue activo con el máximo alcanzado, para poder quitarlo', async () => {
    const { api, store } = setupFavorites(full);
    renderWithFavorites(<FavoriteButton symbol="S3" type="stock" />, store);

    const star = button('Quitar S3 de favoritos') as HTMLButtonElement;
    expect(star.disabled).toBe(false);
    expect(screen.queryByText('Máximo 30 favoritos')).toBeNull();

    await act(async () => {
      fireEvent.click(star);
      await store.settled();
    });
    expect(api.callsOf('remove')).toEqual(['S3']);
  });

  it('al quitar uno vuelve a poder marcarse otro', async () => {
    const { store } = setupFavorites(full);
    renderWithFavorites(
      <>
        <FavoriteButton symbol="S3" type="stock" />
        <FavoriteButton symbol="AAPL" type="stock" />
      </>,
      store,
    );
    expect((button('Añadir AAPL a favoritos') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      fireEvent.click(button('Quitar S3 de favoritos'));
      await store.settled();
    });

    expect((button('Añadir AAPL a favoritos') as HTMLButtonElement).disabled).toBe(false);
  });

  it('usa el máximo que da el servidor', () => {
    const { store } = setupFavorites(['A', 'B'], { max: 2 });
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" size="md" />, store);

    expect(screen.getByText('Máximo 2 favoritos')).toBeTruthy();
  });
});

describe('FavoriteButton: solo acciones y ETF', () => {
  it.each(['stock', 'etf'] as const)('se muestra para %s', (type) => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<FavoriteButton symbol="X" type={type} />, store);

    expect(screen.getByRole('button', { name: 'Añadir X a favoritos' })).toBeTruthy();
  });

  it.each(['forex', 'crypto', 'index', 'commodity', 'bond'] as const)(
    'no se muestra para %s',
    (type) => {
      const { store } = setupFavorites([]);
      const { container } = renderWithFavorites(<FavoriteButton symbol="X" type={type} />, store);

      expect(screen.queryByRole('button')).toBeNull();
      expect(container.querySelector('svg')).toBeNull();
    },
  );

  it('sin proveedor de favoritos no se muestra', () => {
    render(<FavoriteButton symbol="AAPL" type="stock" />);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('mientras se carga la lista por primera vez va deshabilitado', () => {
    const store = new FavoritesStore({ api: new FakeFavoritesApi(), createChannel: () => null });
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    expect((button('Añadir AAPL a favoritos') as HTMLButtonElement).disabled).toBe(true);
  });
});
