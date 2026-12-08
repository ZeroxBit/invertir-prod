'use client';

import { describeAlertCondition, type AlertItem } from '@invertir/shared';
import { ConfirmDialog } from '@/components/ui';
import { deleteAlert } from '@/lib/alerts/api';
import { describeAlertError } from '@/lib/alerts/errors';
import { notifyAlertsChanged } from '@/lib/alerts/events';

export interface DeleteAlertDialogProps {
  /** Alerta que se va a borrar; con `null` el diálogo está cerrado. */
  alert: AlertItem | null;
  onClose: () => void;
  /** Se llama tras borrarla, justo antes de cerrar. */
  onDeleted: (alert: AlertItem) => void;
}

/** Confirmación para borrar una alerta. Si la API falla, deja el mensaje y la alerta intacta. */
export function DeleteAlertDialog({ alert, onClose, onDeleted }: DeleteAlertDialogProps) {
  return (
    <ConfirmDialog
      open={alert !== null}
      onClose={onClose}
      title="¿Borrar esta alerta?"
      description={
        alert
          ? `${alert.instrument.symbol}: ${describeAlertCondition(alert.condition, alert.instrument.currency)}`
          : undefined
      }
      confirmLabel="Borrar alerta"
      onConfirm={async () => {
        if (!alert) return;
        await deleteAlert(alert.id, { cache: 'no-store' });
        notifyAlertsChanged();
        onDeleted(alert);
        onClose();
      }}
      describeError={(failure) =>
        describeAlertError(failure, 'No se pudo borrar la alerta. Inténtalo de nuevo.')
      }
    >
      Dejará de vigilarse y no se puede deshacer. Los avisos que ya generó siguen en el historial.
    </ConfirmDialog>
  );
}
