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

  it('la estrella sola tiene un área táctil de 32 px, sin borde ni texto', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" />, store);

    const star = button('Añadir AAPL a favoritos');
    expect(star.className).toContain('size-8');
    expect(star.className).not.toContain('border');
    expect(star.textContent).toBe('');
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
        <FavoriteButton symbol="AAPL" type="stock" variant="action" />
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
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" variant="action" />, store);

    const star = button('Añadir a favoritos') as HTMLButtonElement;
    expect(star.disabled).toBe(true);
    expect(star.title).toBe('Máximo 30 favoritos');
    expect(screen.getByText('Máximo 30 favoritos').className).not.toContain('sr-only');
    expect(star.getAttribute('aria-describedby')).toBe(
      screen.getByText('Máximo 30 favoritos').getAttribute('id'),
    );
  });

  it('en la estrella sola el texto queda para lectores de pantalla', () => {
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
    renderWithFavorites(<FavoriteButton symbol="AAPL" type="stock" variant="action" />, store);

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

describe('FavoriteButton: botón con texto (ficha)', () => {
  const ficha = (symbol = 'AAPL') => (
    <FavoriteButton symbol={symbol} type="stock" variant="action" />
  );

  it('sin marcar: estrella vacía y «Añadir a favoritos», con aria-pressed="false"', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(ficha(), store);

    const action = button('Añadir a favoritos');
    expect(action.getAttribute('aria-pressed')).toBe('false');
    expect(action.getAttribute('type')).toBe('button');
    expect(action.textContent).toBe('Añadir a favoritos');
    expect((action as HTMLButtonElement).disabled).toBe(false);
    const star = action.querySelector('svg');
    expect(star?.getAttribute('aria-hidden')).toBe('true');
    expect(star?.getAttribute('fill')).toBe('none');
    expect(star?.getAttribute('class') ?? '').not.toContain('text-accent');
  });

  it('marcado: estrella llena de color de acento, «En favoritos», aria-pressed="true" y título «Quitar de favoritos»', () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(ficha(), store);

    const action = button('En favoritos');
    expect(action.getAttribute('aria-pressed')).toBe('true');
    expect(action.title).toBe('Quitar de favoritos');
    expect(action.textContent).toBe('En favoritos');
    const star = action.querySelector('svg');
    expect(star?.getAttribute('fill')).toBe('currentColor');
    expect(star?.getAttribute('class')).toContain('text-accent');
  });

  it('se nombra por su texto visible, sin repetir el símbolo', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(ficha(), store);

    expect(screen.queryByRole('button', { name: 'Añadir AAPL a favoritos' })).toBeNull();
    expect(button('Añadir a favoritos').hasAttribute('aria-label')).toBe(false);
  });

  it('tiene el mismo estilo que «Crear alerta» y «Añadir al portafolio»', () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(ficha(), store);

    // Las mismas clases de forma y de color que esos dos botones.
    for (const name of [
      'h-9',
      'rounded-md',
      'border',
      'bg-surface',
      'px-3',
      'text-sm',
      'font-medium',
      'text-foreground',
      'hover:bg-surface-muted',
      'gap-2',
    ]) {
      expect(button('Añadir a favoritos').className).toContain(name);
    }
  });

  it('al pulsar marca al instante («En favoritos») y guarda en la API; al volver a pulsar lo quita', async () => {
    const { api, store } = setupFavorites([]);
    renderWithFavorites(ficha(), store);

    await act(async () => {
      fireEvent.click(button('Añadir a favoritos'));
      await store.settled();
    });
    expect(button('En favoritos').getAttribute('aria-pressed')).toBe('true');
    expect(api.callsOf('add')).toEqual(['AAPL']);

    await act(async () => {
      fireEvent.click(button('En favoritos'));
      await store.settled();
    });
    expect(button('Añadir a favoritos').getAttribute('aria-pressed')).toBe('false');
    expect(api.callsOf('remove')).toEqual(['AAPL']);
  });

  it('el cambio se ve antes de que responda la API (actualización optimista)', async () => {
    const { api, store } = setupFavorites([]);
    api.hold = true;
    renderWithFavorites(ficha(), store);

    await act(async () => {
      fireEvent.click(button('Añadir a favoritos'));
    });

    expect(button('En favoritos').getAttribute('aria-pressed')).toBe('true');
    expect(api.symbols).toEqual([]);

    api.hold = false;
    await act(async () => {
      api.releaseNext();
      await store.settled();
    });
  });

  it('si la API falla, vuelve a «Añadir a favoritos»', async () => {
    const { api, store } = setupFavorites([]);
    api.failNext('add', new Error('boom'));
    renderWithFavorites(ficha(), store);

    await act(async () => {
      fireEvent.click(button('Añadir a favoritos'));
      await store.settled();
    });

    expect(button('Añadir a favoritos').getAttribute('aria-pressed')).toBe('false');
  });

  it('pasa los datos del instrumento para que aparezca en "Mis favoritos" sin esperar', async () => {
    const { api, store } = setupFavorites([]);
    api.hold = true;
    renderWithFavorites(
      <FavoriteButton
        symbol="MSFT"
        type="stock"
        variant="action"
        item={makeItem('MSFT', 'stock', { name: 'Microsoft' })}
      />,
      store,
    );

    await act(async () => {
      fireEvent.click(button('Añadir a favoritos'));
    });

    expect(store.getSnapshot().items.map((item) => item.instrument.name)).toEqual(['Microsoft']);
    api.hold = false;
    await act(async () => {
      api.releaseNext();
      await store.settled();
    });
  });

  it('con el máximo (30) y sin ser favorito va deshabilitado y el mensaje se ve junto al botón', () => {
    const { store } = setupFavorites(Array.from({ length: 30 }, (_, index) => `S${index}`));
    renderWithFavorites(ficha(), store);

    const action = button('Añadir a favoritos') as HTMLButtonElement;
    expect(action.disabled).toBe(true);
    expect(action.title).toBe('Máximo 30 favoritos');
    const hint = screen.getByText('Máximo 30 favoritos');
    expect(hint.className).not.toContain('sr-only');
    expect(action.getAttribute('aria-describedby')).toBe(hint.getAttribute('id'));
  });

  it('un favorito sigue activo con el máximo alcanzado, para poder quitarlo', async () => {
    const full = Array.from({ length: 30 }, (_, index) => `S${index}`);
    const { api, store } = setupFavorites(full);
    renderWithFavorites(ficha('S3'), store);

    const action = button('En favoritos') as HTMLButtonElement;
    expect(action.disabled).toBe(false);
    expect(screen.queryByText('Máximo 30 favoritos')).toBeNull();

    await act(async () => {
      fireEvent.click(action);
      await store.settled();
    });
    expect(api.callsOf('remove')).toEqual(['S3']);
  });

  it('mientras se carga la lista por primera vez va deshabilitado', () => {
    const store = new FavoritesStore({ api: new FakeFavoritesApi(), createChannel: () => null });
    renderWithFavorites(ficha(), store);

    expect((button('Añadir a favoritos') as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(['stock', 'etf'] as const)('se muestra para %s', (type) => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<FavoriteButton symbol="X" type={type} variant="action" />, store);

    expect(screen.getByRole('button', { name: 'Añadir a favoritos' })).toBeTruthy();
  });

  it.each(['forex', 'crypto', 'index', 'commodity', 'bond'] as const)(
    'no se muestra para %s',
    (type) => {
      const { store } = setupFavorites([]);
      const { container } = renderWithFavorites(
        <FavoriteButton symbol="X" type={type} variant="action" />,
        store,
      );

      expect(screen.queryByRole('button')).toBeNull();
      expect(container.querySelector('svg')).toBeNull();
    },
  );

  it('sin proveedor de favoritos no se muestra', () => {
    render(ficha());

    expect(screen.queryByRole('button')).toBeNull();
  });
});
