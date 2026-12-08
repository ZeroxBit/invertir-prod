'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { Card } from '@/components/ui';

/** Cada cuánto se vuelve a preguntar al servidor mientras se descargan los informes. */
export const POLL_INTERVAL_MS = 3000;

/** Tras cuánto tiempo se avisa de que la descarga tarda más de lo normal. */
export const SLOW_AFTER_MS = 60_000;

/**
 * Estado de carga de los fundamentales: la API está descargando los informes de la SEC (de 2 a 6
 * segundos la primera vez). Vuelve a pedir la página cada 3 s hasta que haya datos, y si a los 60 s
 * sigue sin haberlos, avisa de que tarda más de lo normal y ofrece reintentar.
 *
 * Mientras hay datos (aunque se estén refrescando) este componente no se muestra: ver
 * `FundamentalsGate`.
 */
export function FundamentalsLoading() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [slow, setSlow] = useState(false);

  // Pide la página cada 3 s. Si `router` cambiara de identidad solo se reinicia este intervalo.
  useEffect(() => {
    const poll = setInterval(() => startTransition(() => router.refresh()), POLL_INTERVAL_MS);
    return () => clearInterval(poll);
  }, [router]);

  // Los 60 s cuentan desde que se muestra la carga, pase lo que pase con el intervalo.
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Card role="status" aria-live="polite" aria-busy="true" className="space-y-3 py-8 text-center">
      <span
        aria-hidden="true"
        className="mx-auto block size-6 rounded-full border-2 border-border border-t-accent motion-safe:animate-spin"
      />
      <p className="font-medium">Descargando los informes de la SEC…</p>
      <p className="mx-auto max-w-md text-sm text-muted-foreground">
        La primera vez que se abre una empresa tarda unos segundos. Esta página se actualiza sola.
      </p>
      {slow && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-sm font-medium text-warning">Está tardando más de lo normal.</p>
          <button
            type="button"
            disabled={pending}
            onClick={() => startTransition(() => router.refresh())}
            className="inline-flex cursor-pointer items-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
          >
            {pending ? 'Reintentando…' : 'Reintentar'}
          </button>
        </div>
      )}
    </Card>
  );
}
