'use client';

import { useEffect, useRef } from 'react';
import { useLiveQuotes } from '@/lib/realtime';

/** Tiempo mínimo entre dos peticiones del portafolio provocadas por cotizaciones en vivo. */
export const LIVE_REFRESH_MIN_MS = 5000;

/** Respaldo: se vuelve a pedir cada minuto aunque no lleguen cotizaciones (WebSocket caído). */
export const FALLBACK_REFRESH_MS = 60_000;

/**
 * Mantiene al día los números del portafolio sin recalcularlos en el cliente: cuando llega una
 * cotización de alguna de las posiciones, vuelve a pedir `/portfolio` (`refresh`), AGRUPADO: como
 * mucho una vez cada `minIntervalMs`, con una petición al final si llegaron más cotizaciones
 * mientras tanto. Además, un respaldo cada minuto con la pestaña visible.
 */
export function useLiveRefresh(
  symbols: readonly string[],
  refresh: () => void,
  { minIntervalMs = LIVE_REFRESH_MIN_MS, fallbackMs = FALLBACK_REFRESH_MS } = {},
): void {
  const quotes = useLiveQuotes(symbols);
  const refreshRef = useRef(refresh);
  const lastRun = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstQuotes = useRef(true);

  useEffect(() => {
    refreshRef.current = refresh;
  });

  useEffect(() => {
    lastRun.current = Date.now();
  }, []);

  // Cada cambio en las cotizaciones (menos el de montar) programa una actualización agrupada.
  useEffect(() => {
    if (firstQuotes.current) {
      firstQuotes.current = false;
      return;
    }
    if (timer.current !== null) return;
    const wait = Math.max(0, minIntervalMs - (Date.now() - lastRun.current));
    timer.current = setTimeout(() => {
      timer.current = null;
      lastRun.current = Date.now();
      refreshRef.current();
    }, wait);
  }, [quotes, minIntervalMs]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );

  useEffect(() => {
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      lastRun.current = Date.now();
      refreshRef.current();
    }, fallbackMs);
    return () => clearInterval(interval);
  }, [fallbackMs]);
}
