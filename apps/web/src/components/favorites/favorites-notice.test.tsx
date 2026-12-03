// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { FavoritesProvider } from '@/lib/favorites';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi, makeFavoritesResponse } from '@/lib/favorites/test-utils';
import { FavoritesNotice, NOTICE_TIMEOUT_MS } from './favorites-notice';

let api: FakeFavoritesApi;
let store: FavoritesStore;

function renderNotice() {
  return render(
    <FavoritesProvider store={store}>
      <FavoritesNotice />
    </FavoritesProvider>,
  );
}

/** Provoca un error al marcar y espera a que se revierta. */
async function failToAdd(message: string) {
  api.failNext('add', new ApiError(409, { statusCode: 409, message }));
  await act(async () => {
    store.toggle('MSFT');
    await store.settled();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  api = new FakeFavoritesApi(['AAPL']);
  store = new FavoritesStore({ api, createChannel: () => null });
  store.seed(makeFavoritesResponse(['AAPL']));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('FavoritesNotice', () => {
  it('es una región role="alert" que siempre está en la página, vacía si no hay error', () => {
    renderNotice();

    const region = screen.getByRole('alert');
    expect(region.textContent).toBe('');
    expect(screen.queryByRole('button', { name: 'Cerrar' })).toBeNull();
  });

  it('muestra el texto de la API cuando falla guardar un favorito', async () => {
    renderNotice();

    await failToAdd('Has alcanzado el máximo de 30 favoritos. Quita alguno para añadir otro.');

    expect(screen.getByRole('alert').textContent).toContain(
      'Has alcanzado el máximo de 30 favoritos. Quita alguno para añadir otro.',
    );
  });

  it('se cierra con el botón "Cerrar"', async () => {
    renderNotice();
    await failToAdd('Fallo');

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));

    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('desaparece solo a los 10 segundos', async () => {
    renderNotice();
    await failToAdd('Fallo');

    await act(() => vi.advanceTimersByTimeAsync(NOTICE_TIMEOUT_MS - 1));
    expect(screen.getByRole('alert').textContent).toContain('Fallo');

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('un error nuevo reinicia la cuenta atrás y sustituye al anterior', async () => {
    renderNotice();
    await failToAdd('Primero');
    await act(() => vi.advanceTimersByTimeAsync(NOTICE_TIMEOUT_MS - 1000));

    await failToAdd('Segundo');
    await act(() => vi.advanceTimersByTimeAsync(NOTICE_TIMEOUT_MS - 1000));

    expect(screen.getByRole('alert').textContent).toContain('Segundo');
    expect(screen.getByRole('alert').textContent).not.toContain('Primero');
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole('alert').textContent).toBe('');
  });
});
