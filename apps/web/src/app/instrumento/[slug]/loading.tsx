import { Skeleton } from '@/components/ui';

/** Marcador mientras carga una pestaña de la ficha (la cabecera y las pestañas ya están). */
export default function InstrumentTabLoading() {
  return (
    <div role="status" aria-busy="true" className="space-y-4">
      <Skeleton className="h-72 w-full" />
      <Skeleton className="h-24 w-full" />
      <span className="sr-only">Cargando…</span>
    </div>
  );
}
