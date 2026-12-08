'use client';

import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/components/ui';

export interface InfoTipProps {
  /** Nombre del término que se explica (da el nombre accesible del botón: "Qué es …"). */
  term: string;
  /** La explicación corta. */
  children: ReactNode;
  /** Por dónde se abre: `start` desde el borde izquierdo del botón o `end` desde el derecho. */
  align?: 'start' | 'end';
  className?: string;
}

/**
 * Explicación corta de un término ("Capital neto aportado"). Es un botón (llega con el teclado y se
 * toca en el móvil) que abre un cuadro con el texto al pasar el ratón, al enfocarlo o al pulsarlo;
 * Escape lo cierra. El texto es también la descripción accesible del botón (`aria-describedby`),
 * así que un lector de pantalla lo lee sin abrir nada.
 */
export function InfoTip({ term, children, align = 'start', className }: InfoTipProps) {
  const id = useId();
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const open = pinned || hover || focus;

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setPinned(false);
      setHover(false);
      setFocus(false);
      (event.currentTarget as HTMLElement).blur();
    }
  }

  return (
    <span
      className={cx('relative inline-flex align-middle', className)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button
        type="button"
        aria-label={`Qué es: ${term}`}
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setPinned((current) => !current)}
        onFocus={() => setFocus(true)}
        onBlur={() => {
          setFocus(false);
          setPinned(false);
        }}
        onKeyDown={handleKeyDown}
        className="inline-flex size-5 cursor-help items-center justify-center rounded-full border text-[0.7rem] leading-none font-semibold text-muted-foreground hover:bg-surface-muted hover:text-foreground"
      >
        <span aria-hidden="true">?</span>
      </button>
      <span
        id={id}
        role="tooltip"
        hidden={!open}
        className={cx(
          'absolute top-full z-30 mt-1.5 w-60 max-w-[calc(100vw-2rem)] rounded-md border bg-surface px-3 py-2 text-xs leading-relaxed font-normal whitespace-normal text-foreground shadow-md',
          align === 'end' ? 'right-0' : 'left-0',
        )}
      >
        {children}
      </span>
    </span>
  );
}
