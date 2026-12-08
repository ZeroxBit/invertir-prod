'use client';

import type { NotificationItem } from '@invertir/shared';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { getRealtimeClient } from '@/lib/realtime';
import { BrowserNotifier, type BrowserNotificationsState } from './browser-notifications';
import { NotificationsStore, type NotificationsSnapshot } from './notifications-store';

/** Tiempo mínimo entre dos consultas por recuperar el foco o volver a la pestaña. */
export const REFRESH_MIN_INTERVAL_MS = 3000;

interface NotificationsContextValue {
  store: NotificationsStore;
  browser: BrowserNotifier;
}

/**
 * Contexto con el almacén de avisos y el notificador del navegador (uno por página). Sin proveedor
 * vale `null`: la campana no se pinta y las páginas de alertas funcionan sin avisos.
 */
const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export interface NotificationsProviderProps {
  children: ReactNode;
  /** Almacén ya creado (para los tests); por defecto se crea uno con la API y el WebSocket reales. */
  store?: NotificationsStore;
  /** Notificador del navegador ya creado (para los tests). */
  browser?: BrowserNotifier;
}

/**
 * Proveedor de los avisos, en el layout raíz. En el navegador pide la lista, escucha los avisos del
 * WebSocket compartido con las cotizaciones (no abre otra conexión), vuelve a pedir la lista al
 * recuperar el foco o volver a la pestaña, y reparte cada aviso nuevo al notificador del navegador.
 */
export function NotificationsProvider({
  children,
  store: providedStore,
  browser: providedBrowser,
}: NotificationsProviderProps) {
  const [store] = useState(
    () => providedStore ?? new NotificationsStore({ realtime: getRealtimeClient() }),
  );
  const [browser] = useState(() => providedBrowser ?? new BrowserNotifier());
  const lastRefresh = useRef(0);

  useEffect(() => {
    store.start();
    const stopArrivals = store.subscribeArrivals((item) => browser.notify(item));
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      browser.refresh();
      const now = Date.now();
      if (now - lastRefresh.current < REFRESH_MIN_INTERVAL_MS) return;
      lastRefresh.current = now;
      void store.refetch({ force: true });
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      stopArrivals();
      store.stop();
    };
  }, [store, browser]);

  const [value] = useState(() => ({ store, browser }));
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

const noSubscribe = () => () => {};

/** Estado de los avisos y sus acciones. */
export interface NotificationsView extends NotificationsSnapshot {
  /** `false` si no hay proveedor de avisos. */
  available: boolean;
  refetch(): Promise<void>;
  loadMore(): Promise<void>;
  /** Marca como leídos los avisos indicados, o todos sin argumentos. */
  markRead(ids?: readonly number[]): Promise<void>;
  dismissError(): void;
}

/** Estado cuando no hay proveedor. */
const UNAVAILABLE: NotificationsSnapshot = {
  status: 'ready',
  items: [],
  unreadCount: 0,
  nextCursor: null,
  loadingMore: false,
  stale: false,
  actionError: null,
};

/** Los avisos de alertas (campana e historial). Se renderiza con cada cambio de la lista. */
export function useNotifications(): NotificationsView {
  const context = useContext(NotificationsContext);
  const store = context?.store ?? null;
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    () => store?.getSnapshot() ?? UNAVAILABLE,
    () => store?.getSnapshot() ?? UNAVAILABLE,
  );
  return {
    ...snapshot,
    available: store !== null,
    refetch: () => store?.refetch({ force: true }) ?? Promise.resolve(),
    loadMore: () => store?.loadMore() ?? Promise.resolve(),
    markRead: (ids) => store?.markRead(ids) ?? Promise.resolve(),
    dismissError: () => store?.dismissError(),
  };
}

/** Llama a `callback` con cada aviso NUEVO que llega por el WebSocket (para el mensaje en vivo). */
export function useNotificationArrivals(callback: (item: NotificationItem) => void): void {
  const store = useContext(NotificationsContext)?.store ?? null;
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  });
  useEffect(() => {
    if (!store) return;
    return store.subscribeArrivals((item) => callbackRef.current(item));
  }, [store]);
}

/** Estado de las notificaciones del navegador y las acciones para activarlas o desactivarlas. */
export interface BrowserNotificationsView {
  state: BrowserNotificationsState;
  /** Pide el permiso si hace falta y las activa. Llamar solo desde un clic. */
  enable(): Promise<void>;
  disable(): void;
}

const CHECKING: BrowserNotificationsState = 'checking';

export function useBrowserNotifications(): BrowserNotificationsView {
  const browser = useContext(NotificationsContext)?.browser ?? null;
  const state = useSyncExternalStore(
    browser?.subscribe ?? noSubscribe,
    () => browser?.getSnapshot() ?? 'unsupported',
    () => CHECKING,
  );
  return {
    state,
    enable: () => browser?.enable() ?? Promise.resolve(),
    disable: () => browser?.disable(),
  };
}
