'use client';

import type { AlertItem, AlertsResponse } from '@invertir/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getAlerts } from './api';
import { ALERTS_CHANGED_EVENT } from './events';
import { useNotificationArrivals } from './provider';

/** Cada cuánto se vuelven a pedir las alertas con la página abierta (el último valor visto cambia con cada comprobación). */
export const ALERTS_REFRESH_INTERVAL_MS = 60_000;

/** Tiempo mínimo entre dos consultas por recuperar el foco. */
export const ALERTS_FOCUS_MIN_INTERVAL_MS = 3000;

/**
 * Estado de la lista de alertas:
 *
 * - `loading`: primera consulta en curso;
 * - `ready`: se conoce la lista (aunque una consulta posterior haya fallado: `stale`);
 * - `error`: la primera consulta falló y no hay datos.
 */
export type AlertsStatus = 'loading' | 'ready' | 'error';

export interface AlertsState {
  status: AlertsStatus;
  data: AlertsResponse | null;
  /** La última consulta de refresco falló: se siguen viendo los datos anteriores. */
  stale: boolean;
}

export interface AlertsView extends AlertsState {
  /** Vuelve a pedir las alertas (no lanza otra petición si ya hay una en curso). */
  refetch(): Promise<void>;
  /** Sustituye una alerta por la que devolvió la API (tras pausar, reactivar o editar). */
  replace(item: AlertItem): void;
  /** Quita una alerta de la lista (tras borrarla). */
  remove(id: number): void;
}

/**
 * Las alertas (todas, o solo las de un símbolo) con su máximo e intervalo de comprobación. Se vuelven
 * a pedir al crear, editar o borrar una alerta (`ALERTS_CHANGED_EVENT`), al recuperar el foco, cada
 * minuto con la página visible y cuando llega un aviso nuevo (una alerta se acaba de disparar).
 */
export function useAlerts(symbol?: string): AlertsView {
  const [state, setState] = useState<AlertsState>({ status: 'loading', data: null, stale: false });
  const inFlight = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const alive = useRef(false);
  const lastFocusRefresh = useRef(0);

  const refetch = useCallback((): Promise<void> => {
    if (inFlight.current) {
      // Algo cambió mientras la petición volaba: se repite al terminar.
      again.current = true;
      return inFlight.current;
    }
    const run = async () => {
      do {
        again.current = false;
        try {
          const data = await getAlerts(symbol, { cache: 'no-store' });
          if (alive.current) setState({ status: 'ready', data, stale: false });
        } catch {
          if (alive.current) {
            setState((current) =>
              current.data
                ? { ...current, stale: true }
                : { status: 'error', data: null, stale: false },
            );
          }
        }
      } while (again.current && alive.current);
    };
    const request = run().finally(() => {
      if (inFlight.current === request) inFlight.current = null;
    });
    inFlight.current = request;
    return request;
  }, [symbol]);

  useEffect(() => {
    alive.current = true;
    // El doble montaje de Strict Mode reutiliza la petición que ya vuela.
    if (!inFlight.current) void refetch();
    const onChanged = () => void refetch();
    const onFocus = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusRefresh.current < ALERTS_FOCUS_MIN_INTERVAL_MS) return;
      lastFocusRefresh.current = now;
      void refetch();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refetch();
    }, ALERTS_REFRESH_INTERVAL_MS);
    window.addEventListener(ALERTS_CHANGED_EVENT, onChanged);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      alive.current = false;
      clearInterval(timer);
      window.removeEventListener(ALERTS_CHANGED_EVENT, onChanged);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refetch]);

  // Un aviso nuevo es una alerta que se acaba de disparar: su estado cambió en el servidor.
  useNotificationArrivals(() => void refetch());

  const replace = useCallback((item: AlertItem) => {
    setState((current) =>
      current.data
        ? {
            ...current,
            data: {
              ...current.data,
              items: current.data.items.map((known) => (known.id === item.id ? item : known)),
            },
          }
        : current,
    );
  }, []);

  const remove = useCallback((id: number) => {
    setState((current) =>
      current.data
        ? {
            ...current,
            data: { ...current.data, items: current.data.items.filter((item) => item.id !== id) },
          }
        : current,
    );
  }, []);

  return { ...state, refetch, replace, remove };
}
