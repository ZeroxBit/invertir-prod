'use client';

import type { NotificationItem } from '@invertir/shared';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Skeleton } from '@/components/ui';
import { useNotificationArrivals, useNotifications } from '@/lib/alerts';
import { notificationMessage } from '@/lib/alerts/status';
import { instrumentHref } from '@/lib/links';
import { BellIcon } from './bell-icon';
import { NotificationRow } from './notification-row';

/** Avisos que enseña el panel de la campana (el resto está en /alertas). */
export const PANEL_LIMIT = 8;

/** Cuánto dura el mensaje de un aviso nuevo en pantalla. */
export const LIVE_MESSAGE_MS = 10_000;

/** Texto del contador visible: `9+` a partir de 10. */
export function unreadBadgeText(count: number): string {
  return count > 9 ? '9+' : String(count);
}

/** Nombre accesible del botón: el número exacto aunque el contador visible diga `9+`. */
export function bellLabel(count: number): string {
  if (count <= 0) return 'Avisos de alertas';
  return `Avisos de alertas, ${count} sin leer`;
}

function PanelSkeleton() {
  return (
    <div aria-busy="true" className="space-y-3 px-4 py-3">
      <span className="sr-only">Cargando avisos…</span>
      {[0, 1, 2].map((row) => (
        <div key={row} className="space-y-1.5">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

/**
 * Campana de la cabecera, en todas las páginas. Muestra cuántos avisos hay sin leer (`9+` a partir de
 * 10; el nombre accesible lleva el número exacto) y abre un panel con los últimos: qué se cumplió, a
 * qué precio, cuándo y un enlace a la ficha. Los avisos nuevos llegan en vivo por el WebSocket y se
 * anuncian con un mensaje breve (`aria-live`). Si la API no responde, la cabecera sigue funcionando:
 * el panel dice que no se pudo cargar y deja reintentar.
 *
 * Sin proveedor de avisos no pinta nada.
 */
export function NotificationBell() {
  const view = useNotifications();
  const pathname = usePathname();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [lastPathname, setLastPathname] = useState(pathname);
  const [message, setMessage] = useState<NotificationItem | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Cierra el panel al cambiar de ruta (también con atrás/adelante).
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setOpen(false);
  }

  useNotificationArrivals((item) => setMessage(item));

  // El mensaje de un aviso nuevo se quita solo.
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), LIVE_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [message]);

  // Un clic fuera del panel lo cierra.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  if (!view.available) return null;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && open) {
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  function openItem(item: NotificationItem) {
    setOpen(false);
    if (item.readAt === null) void view.markRead([item.id]);
  }

  const { unreadCount, items, status } = view;
  const visible = items.slice(0, PANEL_LIMIT);

  return (
    <div ref={rootRef} className="relative" onKeyDown={handleKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={bellLabel(unreadCount)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="relative inline-flex size-9 cursor-pointer items-center justify-center rounded-md border text-foreground hover:bg-surface-muted"
      >
        <BellIcon />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            data-testid="unread-count"
            className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-accent px-1 text-center text-[0.7rem] leading-5 font-semibold text-accent-foreground tabular-nums"
          >
            {unreadBadgeText(unreadCount)}
          </span>
        )}
      </button>

      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Avisos de alertas"
          className="fixed inset-x-3 top-[3.75rem] z-50 max-h-[calc(100dvh-4.5rem)] overflow-y-auto rounded-lg border bg-surface shadow-lg sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
            <h2 className="text-sm font-semibold">Avisos</h2>
            <button
              type="button"
              disabled={unreadCount === 0}
              onClick={() => void view.markRead()}
              className="cursor-pointer rounded-md px-2 py-1 text-sm font-medium text-accent hover:bg-accent/10 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent"
            >
              Marcar todo como leído
            </button>
          </div>

          {view.actionError && (
            <p role="alert" className="border-b px-4 py-2 text-sm text-negative">
              {view.actionError.message}
            </p>
          )}

          {status === 'loading' && <PanelSkeleton />}

          {status === 'error' && (
            <div className="space-y-2 px-4 py-4 text-sm">
              <p role="alert">No se pudieron cargar los avisos.</p>
              <p className="text-muted-foreground">
                La API no respondió. El resto de la web sigue funcionando.
              </p>
              <button
                type="button"
                onClick={() => void view.refetch()}
                className="cursor-pointer rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-surface-muted"
              >
                Reintentar
              </button>
            </div>
          )}

          {status === 'ready' && visible.length === 0 && (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              Todavía no tienes avisos. Cuando se dispare una alerta, aparecerá aquí.
            </p>
          )}

          {status === 'ready' && visible.length > 0 && (
            <>
              {view.stale && (
                <p className="border-b px-4 py-2 text-xs text-muted-foreground">
                  No se pudo actualizar la lista; estos son los últimos avisos conocidos.
                </p>
              )}
              <ul className="divide-y">
                {visible.map((item) => (
                  <NotificationRow key={item.id} item={item} onOpen={openItem} />
                ))}
              </ul>
            </>
          )}

          <div className="border-t px-4 py-2.5 text-sm">
            <Link
              href="/alertas"
              onClick={() => setOpen(false)}
              className="font-medium text-accent hover:underline"
            >
              Ver alertas y todo el historial
            </Link>
          </div>
        </div>
      )}

      {/* La región existe siempre: un lector de pantalla solo anuncia lo que cambia dentro de una región ya presente. */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="fixed top-16 right-3 z-50 w-[min(22rem,calc(100vw-1.5rem))] empty:hidden"
      >
        {message && (
          <div
            data-testid="live-message"
            className="flex items-start gap-3 rounded-lg border border-accent/40 bg-surface p-3 text-sm shadow-lg"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Alerta disparada</p>
              <p className="mt-0.5 break-words">{notificationMessage(message)}</p>
              <Link
                href={instrumentHref(message.data.symbol)}
                onClick={() => setMessage(null)}
                className="mt-1 inline-block font-medium text-accent hover:underline"
              >
                Ver {message.data.symbol}
              </Link>
            </div>
            <button
              type="button"
              aria-label="Cerrar mensaje"
              onClick={() => setMessage(null)}
              className="-mt-1 -mr-1 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-surface-muted hover:text-foreground"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
