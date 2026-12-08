'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Modal } from './modal';

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  /** Pregunta, por ejemplo "¿Borrar esta alerta?". */
  title: ReactNode;
  /** Qué se va a borrar (es la descripción accesible del diálogo). */
  description?: ReactNode;
  /** Texto del botón de confirmar ("Borrar alerta"). */
  confirmLabel: string;
  /** Texto del botón mientras la acción está en curso. */
  busyLabel?: string;
  /**
   * La acción. Si lanza, el diálogo sigue abierto y enseña `describeError(fallo)`; si termina bien,
   * es quien la llama quien decide cerrarlo (con `onClose` dentro de esta función o desde fuera).
   */
  onConfirm: () => Promise<void>;
  /** Mensaje (en español) para el fallo de `onConfirm`. */
  describeError: (failure: unknown) => string;
  /** Lo que implica la acción ("No se puede deshacer"). */
  children?: ReactNode;
}

/**
 * Confirmación de una acción destructiva: pregunta, explica, y un botón rojo que ejecuta la acción
 * una sola vez (los clics repetidos no la duplican) mientras el diálogo no se puede cerrar.
 */
export function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel,
  busyLabel = 'Borrando…',
  onConfirm,
  describeError,
  children,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  // Un error de un intento anterior no debe salir al abrir el diálogo otra vez.
  if (!open && error !== null) setError(null);

  async function confirm() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} locked={busy} title={title} description={description}>
      <div className="space-y-4">
        {children && <div className="text-sm text-muted-foreground">{children}</div>}
        {error && (
          <p
            role="alert"
            className="rounded-md border border-negative/40 bg-negative/10 px-3 py-2 text-sm text-negative"
          >
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-10 cursor-pointer rounded-md border px-4 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={busy}
            aria-busy={busy}
            className="h-10 cursor-pointer rounded-md bg-negative px-4 text-sm font-medium text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
