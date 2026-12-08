import type { FundamentalsOverview } from '@invertir/shared';
import type { ReactNode } from 'react';
import { AutoRefresh, RetryButton } from '@/components/markets/auto-refresh';
import { Card } from '@/components/ui';
import { FundamentalsLoading } from './fundamentals-loading';

export interface FundamentalsGateProps {
  /** Estado de la carga (`GET /fundamentals`). */
  status: FundamentalsOverview['status'];
  /** Motivo que da la API cuando el estado es `unavailable` o `error`. */
  message?: string;
  /** ¿Hay datos que mostrar? Si los hay se muestran SIEMPRE, aunque se estén refrescando. */
  hasData: boolean;
  /** Qué se muestra cuando el estado es `ready` pero este periodo o sección no tiene datos. */
  emptyText?: string;
  children: ReactNode;
}

/** Cada cuánto se reintenta sola la carga tras un error. */
const ERROR_RETRY_MS = 15_000;

/**
 * Puerta común de las pestañas de fundamentales:
 *
 * - con datos, los muestra (aunque el estado sea `loading` o `pending` por un refresco);
 * - sin datos y `pending`/`loading`: "Descargando los informes de la SEC…", con refresco cada 3 s
 *   (y, a los 60 s, "Está tardando más de lo normal" con un botón de reintento);
 * - `unavailable` (IFRS, sin informes, sin configurar…): el motivo de la API;
 * - `error`: el motivo de la API, un botón para reintentar y un reintento automático.
 */
export function FundamentalsGate({
  status,
  message,
  hasData,
  emptyText = 'Todavía no hay datos de este periodo.',
  children,
}: FundamentalsGateProps) {
  if (hasData) return <>{children}</>;

  if (status === 'pending' || status === 'loading') return <FundamentalsLoading />;

  if (status === 'unavailable') {
    return (
      <Card role="status" className="space-y-1 py-8 text-center">
        <p className="font-medium">No hay datos fundamentales de esta empresa</p>
        <p className="mx-auto max-w-xl text-sm text-muted-foreground">
          {message ?? 'La fuente no tiene informes financieros de esta empresa.'}
        </p>
      </Card>
    );
  }

  if (status === 'error') {
    return (
      <>
        <Card role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
          <p className="font-medium">No se pudieron cargar los datos fundamentales</p>
          <p className="max-w-xl text-sm text-muted-foreground">
            {message ?? 'Hubo un problema al descargar los informes. Volveremos a intentarlo.'}
          </p>
          <RetryButton />
        </Card>
        <AutoRefresh intervalMs={ERROR_RETRY_MS} />
      </>
    );
  }

  return (
    <Card role="status" className="py-8 text-center">
      <p className="text-sm text-muted-foreground">{emptyText}</p>
    </Card>
  );
}
