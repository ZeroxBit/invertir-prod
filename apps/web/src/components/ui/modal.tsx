'use client';

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ModalProps {
  /** Si el diálogo está abierto. Cerrado no pinta nada. */
  open: boolean;
  /** Se llama al pulsar Escape, la X o fuera del diálogo (salvo con `locked`). */
  onClose: () => void;
  /** Título visible; es el nombre accesible del diálogo. */
  title: ReactNode;
  /** Texto de apoyo bajo el título; es la descripción accesible. */
  description?: ReactNode;
  /** Mientras es `true` no se puede cerrar (por ejemplo, durante un envío). */
  locked?: boolean;
  /** Ancho máximo en pantallas grandes: `md` (por defecto) o `lg`. */
  size?: 'md' | 'lg';
  children: ReactNode;
}

function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !element.hasAttribute('hidden') && element.getClientRects().length > 0,
  );
}

/**
 * Diálogo modal accesible: `role="dialog"` con `aria-modal`, nombre y descripción, foco atrapado
 * dentro (Tab y Mayús+Tab dan la vuelta), Escape y clic fuera lo cierran, el fondo no se desplaza
 * y el foco vuelve a quien lo abrió. En el móvil ocupa toda la pantalla; desde `sm`, una tarjeta
 * centrada con su propio desplazamiento.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  locked = false,
  size = 'md',
  children,
}: ModalProps) {
  const baseId = useId();
  const titleId = `${baseId}-titulo`;
  const descriptionId = `${baseId}-descripcion`;
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const lockedRef = useRef(locked);

  useEffect(() => {
    onCloseRef.current = onClose;
    lockedRef.current = locked;
  });

  // Al abrir: recuerda quién tenía el foco, bloquea el desplazamiento del fondo y enfoca el primer
  // campo. Al cerrar, lo devuelve.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const panel = panelRef.current;
    const first = panel
      ? focusableIn(panel).find((element) => !element.hasAttribute('data-modal-close'))
      : null;
    (first ?? panel)?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!lockedRef.current) onCloseRef.current();
      return;
    }
    if (event.key !== 'Tab' || !panelRef.current) return;
    const items = focusableIn(panelRef.current);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panelRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4"
      data-testid="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !locked) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={cx(
          'flex w-full flex-col overflow-hidden bg-surface text-foreground shadow-xl outline-none sm:max-h-[calc(100dvh-2rem)] sm:rounded-xl sm:border',
          size === 'lg' ? 'sm:max-w-2xl' : 'sm:max-w-xl',
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-0.5 text-sm text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            data-modal-close
            onClick={onClose}
            disabled={locked}
            aria-label="Cerrar"
            className="-mr-1 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
