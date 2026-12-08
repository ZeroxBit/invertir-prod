'use client';

import { describeAlertCondition, type AlertItem } from '@invertir/shared';
import { useEffect, useRef, useState } from 'react';
import { SIMULATED_PRICES_LABEL } from '@/components/simulated-prices-badge';
import { BrowserNotificationsCard } from '@/components/notifications/browser-notifications-card';
import { NotificationHistory } from '@/components/notifications/notification-history';
import { Card, Skeleton } from '@/components/ui';
import { updateAlert } from '@/lib/alerts/api';
import { describeAlertError } from '@/lib/alerts/errors';
import { alertState, describeCheckInterval } from '@/lib/alerts/status';
import { useAlerts } from '@/lib/alerts/use-alerts';
import { AlertCard } from './alert-card';
import { AlertFormDialog } from './alert-form-dialog';
import { DeleteAlertDialog } from './delete-alert-dialog';

/** Cuánto dura el mensaje de confirmación de una acción. */
export const NOTICE_MS = 8000;

type FormState = { mode: 'create' } | { mode: 'edit'; alert: AlertItem };

function ListSkeleton() {
  return (
    <ul aria-busy="true" className="space-y-3">
      <li className="sr-only">Cargando alertas…</li>
      {[0, 1, 2].map((row) => (
        <Card as="li" key={row} aria-hidden="true" className="space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-64 max-w-full" />
          <Skeleton className="h-9 w-56 max-w-full" />
        </Card>
      ))}
    </ul>
  );
}

/**
 * Contenido de /alertas: las alertas con su estado y acciones (pausar, reactivar, editar y borrar con
 * confirmación), el límite (n de 50), cada cuánto se comprueban, las notificaciones del navegador y
 * el historial de avisos. Con precios simulados lo avisa.
 */
export function AlertsView() {
  const alerts = useAlerts();
  const [form, setForm] = useState<FormState | null>(null);
  const [deleting, setDeleting] = useState<AlertItem | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(new Set<number>());

  // El mensaje de confirmación se quita solo.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const { data, status } = alerts;
  const items = data?.items ?? [];
  const max = data?.max ?? 50;
  const full = data !== null && items.length >= max;

  async function change(alert: AlertItem, next: 'active' | 'paused') {
    // Un doble clic no envía dos cambios.
    if (inFlight.current.has(alert.id)) return;
    inFlight.current.add(alert.id);
    setBusy(new Set(inFlight.current));
    setError(null);
    setNotice(null);
    try {
      const updated = await updateAlert(alert.id, { status: next }, { cache: 'no-store' });
      alerts.replace(updated);
      const symbol = updated.instrument.symbol;
      if (next === 'paused') setNotice(`Alerta de ${symbol} pausada.`);
      else if (alertState(updated) === 'waiting') {
        setNotice(
          `Alerta de ${symbol} reactivada. La condición ya se cumple, así que queda en espera hasta que deje de cumplirse.`,
        );
      } else setNotice(`Alerta de ${symbol} reactivada.`);
    } catch (caught) {
      setError(describeAlertError(caught, 'No se pudo actualizar la alerta. Inténtalo de nuevo.'));
    } finally {
      inFlight.current.delete(alert.id);
      setBusy(new Set(inFlight.current));
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-bold tracking-tight">Alertas</h1>
          <p className="mt-1 max-w-2xl text-muted-foreground">
            Recibe un aviso cuando un precio, un cambio del día, el RSI o una media móvil cruce el
            nivel que elijas.
          </p>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={full}
            onClick={() => setForm({ mode: 'create' })}
            className="h-10 cursor-pointer rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Nueva alerta
          </button>
          {full && (
            <p className="text-sm text-muted-foreground">
              Llegaste al máximo de {max} alertas: borra alguna para crear otra.
            </p>
          )}
        </div>
      </header>

      {data?.marketDataKind === 'mock' && (
        <p
          role="note"
          className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
        >
          <strong className="font-semibold text-warning">{SIMULATED_PRICES_LABEL}.</strong> Las
          cotizaciones son datos de prueba: las alertas se disparan con precios que no son reales.
        </p>
      )}

      <Card as="section" aria-labelledby="como-funcionan-titulo" className="space-y-2 text-sm">
        <h2 id="como-funcionan-titulo" className="text-base font-semibold tracking-tight">
          Cómo se comprueban
        </h2>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>
            Se comprueban {describeCheckInterval(data?.quoteIntervalSeconds ?? null)}. Los ETF
            irlandeses (como CSPX.L) solo se actualizan una vez al día.
          </li>
          <li>
            Un cruce que se deshace entre dos comprobaciones no se detecta: si el precio pasa el
            nivel y vuelve antes de la siguiente cotización, no habrá aviso.
          </li>
          <li>
            Cada alerta avisa una sola vez, al cruzar el nivel. Después queda «Disparada» y puedes
            reactivarla.
          </li>
        </ul>
      </Card>

      <section aria-labelledby="alertas-titulo" className="space-y-3">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="alertas-titulo" className="text-lg font-semibold tracking-tight">
            Tus alertas
          </h2>
          {data && (
            <p className="text-sm text-muted-foreground tabular-nums" data-testid="alert-count">
              {items.length} de {max} alertas
            </p>
          )}
        </header>

        <p role="status" className="text-sm empty:hidden">
          {notice}
        </p>
        {error && (
          <p
            role="alert"
            className="rounded-md border border-negative/40 bg-negative/10 px-3 py-2 text-sm text-negative"
          >
            {error}
          </p>
        )}

        {status === 'loading' && <ListSkeleton />}

        {status === 'error' && (
          <Card className="space-y-2 text-sm">
            <p role="alert">No se pudieron cargar las alertas.</p>
            <p className="text-muted-foreground">
              La API no respondió. Inténtalo de nuevo en un momento.
            </p>
            <button
              type="button"
              onClick={() => void alerts.refetch()}
              className="h-9 cursor-pointer rounded-md border px-3 font-medium hover:bg-surface-muted"
            >
              Reintentar
            </button>
          </Card>
        )}

        {status === 'ready' && alerts.stale && (
          <p className="text-xs text-muted-foreground">
            No se pudo actualizar la lista; estos son los últimos datos conocidos.
          </p>
        )}

        {status === 'ready' && items.length === 0 && (
          <Card className="space-y-3 text-sm">
            <p className="font-medium">Todavía no tienes alertas.</p>
            <p className="text-muted-foreground">
              Crea la primera: por ejemplo, avisarte cuando AAPL pase de 200 dólares o cuando el RSI
              de un ETF baje de 30.
            </p>
            <button
              type="button"
              onClick={() => setForm({ mode: 'create' })}
              className="h-9 cursor-pointer rounded-md border px-3 font-medium hover:bg-surface-muted"
            >
              Crear una alerta
            </button>
          </Card>
        )}

        {status === 'ready' && items.length > 0 && (
          <ul className="space-y-3">
            {items.map((alert) => (
              <AlertCard
                key={alert.id}
                alert={alert}
                busy={busy.has(alert.id)}
                onPause={(target) => void change(target, 'paused')}
                onResume={(target) => void change(target, 'active')}
                onEdit={(target) => setForm({ mode: 'edit', alert: target })}
                onDelete={setDeleting}
              />
            ))}
          </ul>
        )}
      </section>

      <BrowserNotificationsCard />

      <NotificationHistory />

      <AlertFormDialog
        open={form !== null}
        alert={form?.mode === 'edit' ? form.alert : null}
        onClose={() => setForm(null)}
        onSaved={(saved, mode) => {
          void alerts.refetch();
          const symbol = saved.instrument.symbol;
          if (mode === 'updated') setNotice(`Alerta de ${symbol} actualizada.`);
          else if (alertState(saved) === 'waiting') {
            setNotice(
              `Alerta de ${symbol} creada. La condición ya se cumple, así que queda en espera hasta que deje de cumplirse.`,
            );
          } else {
            setNotice(
              `Alerta de ${symbol} creada: ${describeAlertCondition(saved.condition, saved.instrument.currency)}.`,
            );
          }
        }}
      />
      <DeleteAlertDialog
        alert={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(removed) => {
          alerts.remove(removed.id);
          setNotice(`Alerta de ${removed.instrument.symbol} borrada.`);
        }}
      />
    </div>
  );
}
