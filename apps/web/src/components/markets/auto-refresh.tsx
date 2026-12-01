'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';

/** Cada cuánto se vuelve a pedir la portada al servidor para reordenar movers y sparklines. */
export const REFRESH_INTERVAL_MS = 60_000;

/**
 * Vuelve a pedir la portada al servidor (`router.refresh()`) cada cierto tiempo, solo si la
 * pestaña está visible. Las cotizaciones de cada fila ya se actualizan solas por WebSocket; esto
 * renueva lo que solo calcula el servidor: el ranking de los movers y las minigráficas.
 */
export function AutoRefresh({ intervalMs = REFRESH_INTERVAL_MS }: { intervalMs?: number }) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        startTransition(() => router.refresh());
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [router, intervalMs]);

  return null;
}

/** Botón "Reintentar" del estado de error: vuelve a pedir la portada sin recargar la página. */
export function RetryButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
      className="inline-flex cursor-pointer items-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
    >
      {pending ? 'Reintentando…' : 'Reintentar'}
    </button>
  );
}
