'use client';

import { MAX_FAVORITES, type FavoritesResponse, type OverviewItem } from '@invertir/shared';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { FavoritesStore, type FavoritesSnapshot } from './store';

/**
 * Contexto con el almacén de favoritos (una sola instancia por página). Lleva el almacén y no su
 * estado: así cambiar un favorito solo vuelve a renderizar a quien lo lee. Sin proveedor vale
 * `null` y los favoritos quedan desactivados (los botones no se muestran).
 */
const FavoritesContext = createContext<FavoritesStore | null>(null);

export interface FavoritesProviderProps {
  children: ReactNode;
  /** Almacén ya creado (para los tests); por defecto se crea uno con la API real. */
  store?: FavoritesStore;
}

/**
 * Proveedor de los favoritos, en el layout raíz. En el navegador pide la lista (si la página no la
 * trajo del servidor con `FavoritesSeed`), avisa y escucha a las demás pestañas, y vuelve a pedir
 * la lista cuando la ventana recupera el foco.
 */
export function FavoritesProvider({ children, store: provided }: FavoritesProviderProps) {
  const [store] = useState(() => provided ?? new FavoritesStore());

  useEffect(() => {
    store.start();
    const refresh = () => {
      if (document.visibilityState === 'visible') void store.refetch();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      store.stop();
    };
  }, [store]);

  return <FavoritesContext.Provider value={store}>{children}</FavoritesContext.Provider>;
}

/** El almacén de favoritos, o `null` si no hay proveedor. */
export function useFavoritesStore(): FavoritesStore | null {
  return useContext(FavoritesContext);
}

const noSubscribe = () => () => {};
const noop = () => {};

/** Estado de los favoritos cuando no hay proveedor. */
const UNAVAILABLE: FavoritesSnapshot = {
  status: 'ready',
  items: [],
  symbols: [],
  count: 0,
  max: MAX_FAVORITES,
  quoteIntervalSeconds: null,
  error: null,
};

/** Estado de los favoritos y sus acciones, para la sección "Mis favoritos" y el aviso de errores. */
export interface FavoritesView extends FavoritesSnapshot {
  /** `false` si no hay proveedor de favoritos. */
  available: boolean;
  isFavorite(symbol: string): boolean;
  toggle(symbol: string, hint?: OverviewItem): void;
  /** Mueve un favorito una posición; devuelve la nueva (desde 1) o `null` si no se pudo. */
  move(symbol: string, delta: -1 | 1): number | null;
  refetch(): Promise<void>;
  dismissError(): void;
}

/** Foto completa de los favoritos: se renderiza con cada cambio. Para un solo símbolo, `useFavoriteState`. */
export function useFavorites(): FavoritesView {
  const store = useFavoritesStore();
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    () => store?.getSnapshot() ?? UNAVAILABLE,
    () => store?.getSnapshot() ?? UNAVAILABLE,
  );

  return useMemo(
    () => ({
      ...snapshot,
      available: store !== null,
      isFavorite: (symbol: string) => snapshot.symbols.includes(symbol.toUpperCase()),
      toggle: (symbol: string, hint?: OverviewItem) => store?.toggle(symbol, hint),
      move: (symbol: string, delta: -1 | 1) => store?.move(symbol, delta) ?? null,
      refetch: () => store?.refetch({ force: true }) ?? Promise.resolve(),
      // Referencia estable: se usa como dependencia de efectos.
      dismissError: store ? store.dismissError : noop,
    }),
    [snapshot, store],
  );
}

/** Estado de la estrella de un símbolo. Solo vuelve a renderizar si cambia lo que le afecta. */
export interface FavoriteState {
  /** `false` si no hay proveedor de favoritos. */
  available: boolean;
  favorite: boolean;
  /** Se llegó al máximo: no se puede marcar otro. */
  full: boolean;
  /** Todavía se está cargando la lista: no se puede marcar. */
  loading: boolean;
  max: number;
  toggle(hint?: OverviewItem): void;
}

export function useFavoriteState(symbol: string): FavoriteState {
  const store = useFavoritesStore();
  const subscribe = store?.subscribe ?? noSubscribe;
  const favorite = useSyncExternalStore(
    subscribe,
    () => store?.isFavorite(symbol) ?? false,
    () => store?.isFavorite(symbol) ?? false,
  );
  const full = useSyncExternalStore(
    subscribe,
    () => store?.isFull() ?? false,
    () => store?.isFull() ?? false,
  );
  const loading = useSyncExternalStore(
    subscribe,
    () => store?.getSnapshot().status === 'loading',
    () => store?.getSnapshot().status === 'loading',
  );
  const max = useSyncExternalStore(
    subscribe,
    () => store?.getSnapshot().max ?? MAX_FAVORITES,
    () => store?.getSnapshot().max ?? MAX_FAVORITES,
  );

  return {
    available: store !== null,
    favorite,
    full,
    loading,
    max,
    toggle: (hint) => store?.toggle(symbol, hint),
  };
}

/**
 * Hidrata los favoritos con los datos que la página trajo del servidor, para que las estrellas
 * salgan ya marcadas en el HTML (sin parpadeo de vacía a llena). Ponlo antes que cualquier
 * estrella. Aplica el cambio durante el render (el almacén avisa en una microtarea) y no hace nada
 * si ya usó esa misma respuesta. Con `null` no hace nada: el cliente pide la lista por su cuenta.
 */
export function FavoritesSeed({ response }: { response: FavoritesResponse | null }) {
  const store = useFavoritesStore();
  if (store && response) store.seed(response);
  return null;
}
