import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { FavoritesProvider } from '@/lib/favorites';
import { FavoritesStore } from '@/lib/favorites/store';
import { FakeFavoritesApi, makeFavoritesResponse } from '@/lib/favorites/test-utils';
import type { FavoritesResponse } from '@invertir/shared';

/** Almacén de favoritos ya cargado, con una API simulada, para probar componentes. */
export function setupFavorites(
  symbols: string[] = [],
  response: Partial<FavoritesResponse> = {},
): { api: FakeFavoritesApi; store: FavoritesStore } {
  const api = new FakeFavoritesApi(symbols);
  const store = new FavoritesStore({ api, createChannel: () => null });
  store.seed(makeFavoritesResponse(symbols, response));
  return { api, store };
}

/** Renderiza un componente dentro del proveedor de favoritos. */
export function renderWithFavorites(ui: ReactElement, store: FavoritesStore) {
  return render(<FavoritesProvider store={store}>{ui}</FavoritesProvider>);
}
