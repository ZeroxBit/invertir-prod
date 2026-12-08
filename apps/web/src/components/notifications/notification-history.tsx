'use client';

import { Card, Skeleton } from '@/components/ui';
import { useNotifications } from '@/lib/alerts';
import { NotificationRow } from './notification-row';

/**
 * Historial de avisos paginado (de 20 en 20 con "Cargar más"). Es la misma lista que la campana, así
 * que un aviso nuevo aparece arriba al instante y nunca se duplica.
 */
export function NotificationHistory() {
  const view = useNotifications();
  const { items, status, unreadCount } = view;

  return (
    <section aria-labelledby="historial-titulo" className="space-y-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="historial-titulo" className="text-lg font-semibold tracking-tight">
            Historial de avisos
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {unreadCount === 0
              ? 'No tienes avisos sin leer.'
              : `${unreadCount} ${unreadCount === 1 ? 'aviso sin leer' : 'avisos sin leer'}.`}
          </p>
        </div>
        <button
          type="button"
          disabled={unreadCount === 0}
          onClick={() => void view.markRead()}
          className="h-9 cursor-pointer rounded-md border px-3 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          Marcar todo como leído
        </button>
      </header>

      {view.actionError && (
        <p
          role="alert"
          className="rounded-md border border-negative/40 bg-negative/10 px-3 py-2 text-sm text-negative"
        >
          {view.actionError.message}
        </p>
      )}

      {status === 'loading' && (
        <Card aria-busy="true" className="space-y-3">
          <span className="sr-only">Cargando avisos…</span>
          {[0, 1, 2].map((row) => (
            <div key={row} className="space-y-1.5">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          ))}
        </Card>
      )}

      {status === 'error' && (
        <Card className="space-y-2 text-sm">
          <p role="alert">No se pudo cargar el historial de avisos.</p>
          <button
            type="button"
            onClick={() => void view.refetch()}
            className="h-9 cursor-pointer rounded-md border px-3 font-medium hover:bg-surface-muted"
          >
            Reintentar
          </button>
        </Card>
      )}

      {status === 'ready' && items.length === 0 && (
        <Card className="text-sm text-muted-foreground">
          Todavía no se ha disparado ninguna alerta. Cuando ocurra, el aviso quedará aquí.
        </Card>
      )}

      {status === 'ready' && items.length > 0 && (
        <Card padding="none" className="overflow-hidden">
          {view.stale && (
            <p className="border-b px-4 py-2 text-xs text-muted-foreground">
              No se pudo actualizar el historial; estos son los últimos avisos conocidos.
            </p>
          )}
          <ul className="divide-y">
            {items.map((item) => (
              <NotificationRow
                key={item.id}
                item={item}
                onOpen={(opened) => {
                  if (opened.readAt === null) void view.markRead([opened.id]);
                }}
              />
            ))}
          </ul>
          {view.nextCursor && (
            <div className="border-t p-3 text-center">
              <button
                type="button"
                disabled={view.loadingMore}
                onClick={() => void view.loadMore()}
                className="h-9 cursor-pointer rounded-md border px-4 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                {view.loadingMore ? 'Cargando…' : 'Cargar más'}
              </button>
            </div>
          )}
        </Card>
      )}
    </section>
  );
}
