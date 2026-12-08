'use client';

import { isHoldable, type InstrumentSummary } from '@invertir/shared';
import { useState } from 'react';
import { cx } from '@/components/ui';
import { TransactionDialog } from './transaction-dialog';

export interface AddTransactionButtonProps {
  /** Instrumento con el que se abre el formulario. */
  instrument: InstrumentSummary;
  className?: string;
}

/**
 * Botón "Añadir al portafolio" para la ficha de un instrumento: abre el formulario de operaciones
 * (que se titula "Añadir operación") con el instrumento ya elegido. Solo se pinta para lo que se puede tener en el portafolio (acciones,
 * ETF y cripto); con una divisa o un índice no devuelve nada.
 */
export function AddTransactionButton({ instrument, className }: AddTransactionButtonProps) {
  const [open, setOpen] = useState(false);

  if (!isHoldable(instrument.type)) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={cx(
          'inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-muted',
          className,
        )}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
        Añadir al portafolio
      </button>
      <TransactionDialog open={open} onClose={() => setOpen(false)} instrument={instrument} />
    </>
  );
}
