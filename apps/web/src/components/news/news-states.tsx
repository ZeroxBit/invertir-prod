import type { ReactNode } from 'react';
import { Card, Skeleton, cx } from '@/components/ui';

const PRIMARY_BUTTON =
  'inline-flex cursor-pointer items-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-wait disabled:opacity-60';

const SECONDARY_BUTTON =
  'inline-flex cursor-pointer items-center rounded-md border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-muted disabled:cursor-wait disabled:opacity-60';

/** Texto de la espera mientras se descargan las noticias. */
export const SEARCHING_TEXT = 'Buscando noticias…';

/** Marcadores de posición de varias noticias (titular, medio y resumen). */
function SkeletonRows({ count, summary }: { count: number; summary: boolean }) {
  return (
    <div aria-hidden="true" className="divide-y">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-2 py-3">
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-3 w-1/3" />
          {summary && <Skeleton className="h-3 w-4/5" />}
        </div>
      ))}
    </div>
  );
}

/**
 * Esqueleto de una lista de noticias que se está descargando, con "Buscando noticias…". Es una
 * región de estado (`role="status"`) ocupada (`aria-busy`).
 */
export function NewsLoading({
  rows = 4,
  summary = true,
  className,
}: {
  rows?: number;
  summary?: boolean;
  className?: string;
}) {
  return (
    <div role="status" aria-busy="true" className={cx('space-y-1', className)}>
      <p className="text-sm text-muted-foreground">{SEARCHING_TEXT}</p>
      <SkeletonRows count={rows} summary={summary} />
    </div>
  );
}

/** Botón "Reintentar" de los estados de error. */
export function RetryNewsButton({
  onClick,
  busy = false,
}: {
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={busy} className={PRIMARY_BUTTON}>
      {busy ? 'Reintentando…' : 'Reintentar'}
    </button>
  );
}

/** Tarjeta centrada de un estado sin noticias: título, explicación y, si procede, un botón. */
export function NewsNotice({
  title,
  children,
  role = 'status',
  action,
}: {
  title: string;
  children?: ReactNode;
  role?: 'status' | 'alert';
  action?: ReactNode;
}) {
  return (
    <Card role={role} className="flex flex-col items-center gap-3 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-xl text-sm text-muted-foreground">{children}</div>}
      {action}
    </Card>
  );
}

/** Aviso pequeño sobre una lista que sí tiene noticias (no se pudieron actualizar). */
export function NewsInlineNote({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-xs text-warning">
      {children}
    </p>
  );
}

/** Pie de la lista: "Cargar más", un error recuperable o el final. */
export function LoadMore({
  hasMore,
  loading,
  failed,
  onLoadMore,
  endText,
}: {
  hasMore: boolean;
  loading: boolean;
  failed: boolean;
  onLoadMore: () => void;
  endText: string;
}) {
  if (!hasMore) {
    return <p className="text-center text-sm text-muted-foreground">{endText}</p>;
  }
  return (
    <div className="flex flex-col items-center gap-2">
      {failed && !loading && (
        <p role="alert" className="text-sm text-warning">
          No se pudieron cargar más noticias. Las que ya ves siguen aquí.
        </p>
      )}
      <button type="button" onClick={onLoadMore} disabled={loading} className={SECONDARY_BUTTON}>
        {loading ? 'Cargando…' : failed ? 'Reintentar' : 'Cargar más'}
      </button>
    </div>
  );
}
