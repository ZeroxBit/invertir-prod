'use client';

import { isAlertable, type AlertItem, type InstrumentSummary } from '@invertir/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BellIcon } from '@/components/notifications/bell-icon';
import { cx } from '@/components/ui';
import { alertState } from '@/lib/alerts/status';
import { useAlerts } from '@/lib/alerts/use-alerts';
import { AlertFormDialog } from './alert-form-dialog';

export interface CreateAlertButtonProps {
  /** Instrumento de la ficha: el formulario se abre con él ya elegido. */
  instrument: InstrumentSummary;
  className?: string;
}

/** Cuánto dura el mensaje de "alerta creada". */
const NOTICE_MS = 8000;

function Inner({ instrument, className }: CreateAlertButtonProps) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const alerts = useAlerts(instrument.symbol);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const active = alerts.data?.items.filter((alert) => alert.status === 'active').length ?? 0;

  function saved(alert: AlertItem) {
    setNotice(
      alertState(alert) === 'waiting'
        ? 'Alerta creada. La condición ya se cumple: queda en espera.'
        : 'Alerta creada.',
    );
  }

  return (
    <>
      <div className={cx('inline-flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
        >
          <BellIcon width={16} height={16} />
          Crear alerta
        </button>
        {active > 0 && (
          <Link
            href="/alertas"
            className="text-sm text-accent hover:underline"
            data-testid="active-alerts"
          >
            {active === 1 ? '1 alerta activa' : `${active} alertas activas`}
          </Link>
        )}
      </div>
      <p role="status" className="basis-full text-sm text-muted-foreground empty:hidden">
        {notice}
      </p>
      <AlertFormDialog
        open={open}
        instrument={instrument}
        onClose={() => setOpen(false)}
        onSaved={saved}
      />
    </>
  );
}

/**
 * Botón "Crear alerta" de la ficha: abre el formulario con el instrumento ya puesto. Si el
 * instrumento ya tiene alertas activas, lo dice con el número (enlace a /alertas). Solo se pinta para
 * acciones, ETF, divisas y cripto; con un índice, una materia prima o un bono no devuelve nada.
 * Si la API no responde, el botón sigue funcionando y simplemente no muestra el número.
 */
export function CreateAlertButton(props: CreateAlertButtonProps) {
  if (!isAlertable(props.instrument.type)) return null;
  return <Inner {...props} />;
}
