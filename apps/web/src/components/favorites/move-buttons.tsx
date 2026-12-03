'use client';

import type { SVGProps } from 'react';

export interface MoveButtonsProps {
  symbol: string;
  /** Posición de la fila (desde 0) y número de filas: en los extremos un botón queda deshabilitado. */
  position: number;
  count: number;
  onMove: (symbol: string, delta: -1 | 1) => void;
}

function Chevron({ down, ...props }: { down?: boolean } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d={down ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'} />
    </svg>
  );
}

const BUTTON_CLASS =
  'inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent';

/**
 * Botones "Subir" y "Bajar" de una fila de la lista de favoritos (reordenar sin arrastrar). Cada
 * uno nombra el símbolo ("Subir AAPL") y el de la fila de arriba (o de abajo) del todo va
 * deshabilitado. Llevan `data-move` para que la lista les devuelva el foco tras mover la fila.
 */
export function MoveButtons({ symbol, position, count, onMove }: MoveButtonsProps) {
  return (
    <span className="inline-flex gap-1">
      <button
        type="button"
        aria-label={`Subir ${symbol}`}
        title="Subir"
        disabled={position <= 0}
        data-move={`${symbol}:up`}
        onClick={() => onMove(symbol, -1)}
        className={BUTTON_CLASS}
      >
        <Chevron />
      </button>
      <button
        type="button"
        aria-label={`Bajar ${symbol}`}
        title="Bajar"
        disabled={position >= count - 1}
        data-move={`${symbol}:down`}
        onClick={() => onMove(symbol, 1)}
        className={BUTTON_CLASS}
      >
        <Chevron down />
      </button>
    </span>
  );
}
