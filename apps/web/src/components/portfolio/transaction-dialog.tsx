'use client';

import type { InstrumentSummary, PortfolioTransaction } from '@invertir/shared';
import { useState } from 'react';
import { Modal } from '@/components/ui';
import { TransactionForm } from './transaction-form';

export interface TransactionDialogProps {
  open: boolean;
  onClose: () => void;
  /** Instrumento con el que se abre el formulario (al crear desde una ficha). */
  instrument?: InstrumentSummary | null;
  /** Operación que se edita; sin ella, se crea una nueva. */
  transaction?: PortfolioTransaction;
  /** Se llama con la operación guardada (creada o editada), antes de cerrar. */
  onSaved?: (transaction: PortfolioTransaction) => void;
}

/**
 * Diálogo accesible para crear o editar una operación. Se cierra al guardar; mientras se envía no
 * se puede cerrar. El formulario se vuelve a montar cada vez que se abre (empieza limpio).
 */
export function TransactionDialog({
  open,
  onClose,
  instrument,
  transaction,
  onSaved,
}: TransactionDialogProps) {
  const [busy, setBusy] = useState(false);

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={busy}
      title={transaction ? 'Editar operación' : 'Añadir operación'}
      description={
        transaction
          ? 'Cambia lo que haga falta; las posiciones y ganancias se recalculan.'
          : 'Registra una compra, venta, dividendo o split. Todo se calcula a partir de tus operaciones.'
      }
    >
      <TransactionForm
        instrument={instrument}
        transaction={transaction}
        onBusyChange={setBusy}
        onCancel={onClose}
        onSaved={(saved) => {
          onSaved?.(saved);
          onClose();
        }}
      />
    </Modal>
  );
}
