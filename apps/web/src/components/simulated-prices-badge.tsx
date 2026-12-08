'use client';

import { useId, type KeyboardEvent } from 'react';
import { cx } from '@/components/ui';

/** Texto de la insignia. */
export const SIMULATED_PRICES_LABEL = 'Precios simulados';

/** Explicación de la insignia (tooltip y descripción accesible). */
export const SIMULATED_PRICES_EXPLANATION =
  'Las cotizaciones y los gráficos de precios son datos de prueba. Los datos fundamentales son reales.';

/**
 * Insignia "Precios simulados": avisa de que las cotizaciones son datos de prueba (la API usa el
 * proveedor simulado) mientras los fundamentales son reales. Es un botón (se puede enfocar con el
 * teclado y tocar en el móvil) que muestra la explicación al pasar el ratón o al enfocarlo, y la
 * explicación también es su descripción accesible (`aria-describedby`). Escape la cierra.
 */
export function SimulatedPricesBadge({
  className,
  align = 'start',
}: {
  className?: string;
  /** Por dónde se abre la explicación: `start` desde el borde izquierdo de la insignia y `end` (desde `sm`) desde el derecho, para una insignia pegada al margen derecho. */
  align?: 'start' | 'end';
}) {
  const tooltipId = useId();

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape') event.currentTarget.blur();
  }

  return (
    <span className={cx('group relative inline-flex', className)} data-testid="simulated-prices">
      <button
        type="button"
        aria-describedby={tooltipId}
        onKeyDown={handleKeyDown}
        className="inline-flex cursor-help items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[0.7rem] leading-4 font-medium whitespace-nowrap text-warning"
      >
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
        {SIMULATED_PRICES_LABEL}
      </button>
      <span
        id={tooltipId}
        role="tooltip"
        className={cx(
          'pointer-events-none absolute top-full z-50 mt-1.5 hidden w-64 max-w-[calc(100vw-2rem)] rounded-md border bg-surface px-3 py-2 text-xs leading-relaxed font-normal whitespace-normal text-foreground shadow-md group-focus-within:block group-hover:block',
          align === 'end' ? 'left-0 sm:right-0 sm:left-auto' : 'left-0',
        )}
      >
        {SIMULATED_PRICES_EXPLANATION}
      </span>
    </span>
  );
}
