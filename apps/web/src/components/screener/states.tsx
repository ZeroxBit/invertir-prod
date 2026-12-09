import type { ScreenerQuery } from '@invertir/shared';
import Link from 'next/link';
import { NewsNotice, RetryNewsButton } from '@/components/news/news-states';
import { screenerHref, withoutFilters } from '@/lib/screener/href';

const LINK_BUTTON =
  'inline-flex cursor-pointer items-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90';

/** La API no respondió: error con «Reintentar» (vuelve a pedir la página al servidor). */
export function LoadError({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  return (
    <NewsNotice
      title="No se pudo cargar el filtro"
      role="alert"
      action={<RetryNewsButton onClick={onRetry} busy={busy} />}
    >
      No pudimos obtener los valores en este momento. Es un problema temporal: puedes volver a
      intentarlo.
    </NewsNotice>
  );
}

/** No hay ningún valor con datos en todo el universo. */
export function EmptyUniverse() {
  return (
    <NewsNotice title="Todavía no hay valores con datos para filtrar">
      <p>
        Los valores llegan con cada favorito, posición o alerta, y con las fichas de acciones que
        abres. Añade acciones o ETF a favoritos para empezar.
      </p>
      <p className="mt-3">
        <Link href="/acciones" className="font-medium text-accent hover:underline">
          Ver acciones
        </Link>
      </p>
    </NewsNotice>
  );
}

/** Hay valores, pero ninguno cumple los filtros. */
export function NoResults({ query }: { query: ScreenerQuery }) {
  return (
    <NewsNotice
      title="Ningún valor cumple estos filtros."
      action={
        <Link href={screenerHref(withoutFilters(query))} scroll={false} className={LINK_BUTTON}>
          Limpiar filtros
        </Link>
      }
    />
  );
}
