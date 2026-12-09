'use client';

import { isFavoritable, type InstrumentDetail } from '@invertir/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { StarIcon } from '@/components/favorites/star-icon';
import { Card } from '@/components/ui';
import { itemFromInstrument, useFavoriteState } from '@/lib/favorites';
import { WORKER_DOWN_NOTICE, useWorkerStatus } from '@/lib/worker-status';

/** Cada cuánto se vuelve a pedir la ficha mientras el worker empieza a seguir el instrumento. */
export const FOLLOW_POLL_MS = 3000;

/** Tras cuánto tiempo se avisa de que está tardando más de lo normal. */
export const FOLLOW_SLOW_AFTER_MS = 60_000;

type NoticeInstrument = Pick<
  InstrumentDetail,
  'symbol' | 'name' | 'exchange' | 'type' | 'currency' | 'quote' | 'intraday' | 'micCode'
>;

/** Explicación para lo que no se puede marcar como favorito (divisas, cripto…): `TRACKED_SYMBOLS`. */
function TrackedSymbolsNotice() {
  return (
    <Card role="note" className="border-warning/40 bg-warning/10 text-sm">
      <p className="font-medium text-foreground">
        Este instrumento no está en seguimiento: no hay cotizaciones ni velas.
      </p>
      <p className="mt-1 text-muted-foreground">
        Para seguirlo, añádelo a{' '}
        <code className="rounded bg-surface-muted px-1 py-0.5 text-xs text-foreground">
          TRACKED_SYMBOLS
        </code>{' '}
        en el{' '}
        <code className="rounded bg-surface-muted px-1 py-0.5 text-xs text-foreground">.env</code> y
        reinicia el worker.
      </p>
    </Card>
  );
}

/**
 * Tras marcarlo como favorito: el worker empieza a seguir el instrumento (carga su historial y su
 * cotización). La ficha se vuelve a pedir cada 3 s hasta que `tracked` pasa a verdadero; entonces
 * el layout deja de pintar este aviso.
 *
 * Si la API dice que el worker no está en marcha, el título pasa a "Sin datos todavía" (no se está
 * cargando nada) y se explica en lugar de prometer datos "enseguida". La página sigue refrescándose,
 * así que todo vuelve a la normalidad ("Cargando sus datos…") cuando se arranca.
 */
function LoadingData() {
  const router = useRouter();
  const worker = useWorkerStatus();
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const poll = setInterval(() => router.refresh(), FOLLOW_POLL_MS);
    return () => clearInterval(poll);
  }, [router]);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), FOLLOW_SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Card
      role="status"
      aria-live="polite"
      aria-busy={worker !== 'down'}
      className="border-warning/40 bg-warning/10 text-sm"
    >
      <p className="font-medium text-foreground">
        {worker === 'down' ? 'Sin datos todavía' : 'Cargando sus datos…'}
      </p>
      {worker === 'down' ? (
        <p className="mt-1 font-medium text-warning">{WORKER_DOWN_NOTICE}</p>
      ) : (
        <p className="mt-1 text-muted-foreground">
          Ya se está siguiendo. Esta página se actualiza sola en cuanto haya precios y gráficos.
        </p>
      )}
      {slow && worker !== 'down' && (
        <p className="mt-2 font-medium text-warning">
          Está tardando más de lo normal. Si el worker no está en marcha, no habrá datos.
        </p>
      )}
    </Card>
  );
}

/**
 * Segunda línea del aviso de un instrumento que se puede seguir: lo que pasará al seguirlo. Con el
 * worker apagado no promete datos "en unos segundos": dice por qué no llegarán todavía. Es un
 * componente aparte para que solo consulte el estado del worker mientras se muestra este aviso.
 */
function FollowHint() {
  const worker = useWorkerStatus();
  if (worker === 'down') {
    return (
      <>
        <p className="mt-1 text-muted-foreground">Añádelo a favoritos para seguirlo.</p>
        <p className="mt-1 font-medium text-warning">{WORKER_DOWN_NOTICE}</p>
      </>
    );
  }
  return (
    <p className="mt-1 text-muted-foreground">
      Añádelo a favoritos para seguirlo; tendrá datos en unos segundos.
    </p>
  );
}

/** Acciones y ETF: se pueden seguir marcándolos como favoritos, desde aquí mismo. */
function FollowNotice({ instrument }: { instrument: NoticeInstrument }) {
  const { available, favorite, full, loading, max, toggle } = useFavoriteState(instrument.symbol);

  // Sin proveedor de favoritos no se puede seguir desde aquí: queda la explicación de siempre.
  if (!available) return <TrackedSymbolsNotice />;
  if (favorite) return <LoadingData />;

  const blocked = full || loading;
  return (
    <Card role="note" className="border-warning/40 bg-warning/10 text-sm">
      <p className="font-medium text-foreground">
        Este instrumento no está en seguimiento: sus precios y gráficos no se actualizan.
      </p>
      <FollowHint />
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          disabled={blocked}
          onClick={() => toggle(itemFromInstrument({ ...instrument, tracked: false, stats: null }))}
          className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <StarIcon width={16} height={16} />
          Seguir {instrument.symbol}
        </button>
        {full && <span className="text-muted-foreground">Máximo {max} favoritos</span>}
      </div>
    </Card>
  );
}

/**
 * Aviso de un instrumento que el worker no sigue (sin cotizaciones ni velas nuevas).
 *
 * - Acciones y ETF: se pueden seguir desde aquí con un botón que lo marca como favorito (un
 *   favorito se sigue solo). Al marcarlo, el aviso pasa a "Cargando sus datos…" y la página se
 *   refresca sola hasta que esté en seguimiento.
 * - Divisas, cripto y el resto (no favoritables): se explica `TRACKED_SYMBOLS`.
 */
export function UntrackedNotice({ instrument }: { instrument: NoticeInstrument }) {
  if (!isFavoritable(instrument.type)) return <TrackedSymbolsNotice />;
  return <FollowNotice instrument={instrument} />;
}
