'use client';

import { Badge, Card } from '@/components/ui';
import { BROWSER_NOTIFICATIONS_TEXT } from '@/lib/alerts/browser-notifications';
import { useBrowserNotifications } from '@/lib/alerts';

/**
 * Activa o desactiva las notificaciones del navegador. El permiso SOLO se pide al pulsar el botón,
 * nunca al cargar la página. Explica que llegan únicamente con la web abierta en alguna pestaña, y
 * qué hacer si el navegador las bloqueó o no las admite.
 */
export function BrowserNotificationsCard() {
  const { state, enable, disable } = useBrowserNotifications();
  const text = BROWSER_NOTIFICATIONS_TEXT;

  const status =
    state === 'on' ? (
      <Badge variant="positive">Activadas</Badge>
    ) : state === 'denied' ? (
      <Badge variant="negative">Bloqueadas</Badge>
    ) : state === 'unsupported' ? (
      <Badge>No disponibles</Badge>
    ) : state === 'checking' ? null : (
      <Badge>Desactivadas</Badge>
    );

  return (
    <Card as="section" aria-labelledby="notificaciones-navegador-titulo" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id="notificaciones-navegador-titulo" className="text-base font-semibold tracking-tight">
          Notificaciones del navegador
        </h2>
        {status}
      </div>
      <p className="text-sm text-muted-foreground">{text.intro}</p>

      {state === 'unsupported' && <p className="text-sm">{text.unsupported}</p>}
      {state === 'denied' && (
        <p role="note" className="text-sm">
          {text.denied}
        </p>
      )}
      {state === 'off' && <p className="text-sm">{text.off}</p>}
      {state === 'on' && <p className="text-sm">{text.on}</p>}

      {(state === 'prompt' || state === 'off') && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => void enable()}
            className="h-9 cursor-pointer rounded-md bg-accent px-3 text-sm font-medium text-accent-foreground hover:opacity-90"
          >
            Activar notificaciones
          </button>
          {state === 'prompt' && (
            <span className="text-sm text-muted-foreground">{text.prompt}</span>
          )}
        </div>
      )}
      {state === 'on' && (
        <div className="pt-1">
          <button
            type="button"
            onClick={disable}
            className="h-9 cursor-pointer rounded-md border px-3 text-sm font-medium hover:bg-surface-muted"
          >
            Desactivar notificaciones
          </button>
        </div>
      )}
    </Card>
  );
}
