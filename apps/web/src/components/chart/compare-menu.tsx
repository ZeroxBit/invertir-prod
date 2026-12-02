'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { InstrumentSummary } from '@invertir/shared';
import { cx } from '@/components/ui';
import { SearchBox } from '@/components/search';
import { MAX_COMPARE, compareBlockedReason } from './lib/compare';

export interface CompareMenuProps {
  /** Símbolo principal del gráfico. */
  main: string;
  /** Símbolos que ya se comparan. */
  symbols: readonly string[];
  /** Se llama con el símbolo elegido (ya comprobado: no es el principal, ni repetido, ni de más). */
  onAdd: (item: InstrumentSummary) => void;
}

/**
 * Botón "Comparar" con un diálogo (no modal) que contiene el buscador de instrumentos: elegir un
 * resultado lo añade a la comparación en lugar de navegar a su ficha. Al abrirse el foco va al
 * campo de búsqueda; Escape cierra el diálogo y devuelve el foco al botón; un clic fuera también
 * lo cierra. Con 3 símbolos ya comparados, explica que hay que quitar alguno.
 */
export function CompareMenu({ main, symbols, onAdd }: CompareMenuProps) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  const atLimit = symbols.length >= MAX_COMPARE;

  function close(returnFocus: boolean) {
    setOpen(false);
    setMessage(null);
    if (returnFocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setMessage(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    // El buscador gestiona el Escape mientras tenga una lista o texto que cerrar; si no, llega aquí.
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      close(true);
    }
  }

  function choose(item: InstrumentSummary) {
    const reason = compareBlockedReason(symbols, main, item.symbol);
    if (reason) {
      setMessage(reason);
      return;
    }
    onAdd(item);
    setAnnouncement(`${item.symbol} añadido a la comparación`);
    close(true);
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => {
          setOpen((value) => !value);
          setMessage(null);
        }}
        className={cx(
          'inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors hover:bg-surface-muted sm:h-8',
          open && 'bg-surface-muted',
        )}
      >
        Comparar
        {symbols.length > 0 && (
          <span className="tabular rounded-full bg-accent px-1.5 text-[0.7rem] leading-4 text-accent-foreground">
            {symbols.length}
          </span>
        )}
      </button>

      {open && (
        <div
          id={dialogId}
          role="dialog"
          aria-label="Comparar con otro símbolo"
          onKeyDown={onKeyDown}
          className="absolute top-full left-0 z-30 mt-1 w-[min(26rem,calc(100vw-2rem))] space-y-2 rounded-lg border bg-surface p-3 shadow-lg sm:right-0 sm:left-auto"
        >
          {atLimit ? (
            <p role="note" className="text-sm text-warning">
              Máximo {MAX_COMPARE} símbolos: quita alguno para añadir otro.
            </p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Busca un símbolo para ver su cambio en % junto al de {main} (hasta {MAX_COMPARE}).
              </p>
              <SearchBox variant="panel" autoFocus shortcuts={false} onSelect={choose} />
            </>
          )}
          {message && (
            <p role="alert" className="text-xs text-negative">
              {message}
            </p>
          )}
        </div>
      )}

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
