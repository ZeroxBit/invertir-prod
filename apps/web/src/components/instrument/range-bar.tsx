import { cx } from '@/components/ui';
import { rangePosition } from './lib/key-stats';

export interface RangeBarProps {
  /** Texto del extremo inferior (ya formateado). */
  lowLabel: string;
  /** Texto del extremo superior (ya formateado). */
  highLabel: string;
  low: number;
  high: number;
  /** Valor actual, o `null` si no se conoce (no se dibuja el marcador). */
  value: number | null | undefined;
  /** Qué mide la barra, para lectores de pantalla ("Rango del día"). */
  label: string;
  /** Valor actual ya formateado, para lectores de pantalla. */
  valueLabel: string;
  className?: string;
}

/**
 * Rango con una barra que marca dónde está el valor actual entre el mínimo y el máximo. La barra
 * es un `meter` de ARIA (valor mínimo, máximo y actual); el texto de los extremos va a los lados.
 */
export function RangeBar({
  lowLabel,
  highLabel,
  low,
  high,
  value,
  label,
  valueLabel,
  className,
}: RangeBarProps) {
  const position = typeof value === 'number' ? rangePosition(value, low, high) : null;

  return (
    <div className={cx('flex items-center gap-2 text-xs', className)}>
      <span className="tabular shrink-0">{lowLabel}</span>
      <div
        role={position === null ? 'presentation' : 'meter'}
        aria-label={position === null ? undefined : label}
        aria-valuemin={position === null ? undefined : low}
        aria-valuemax={position === null ? undefined : high}
        aria-valuenow={position === null || typeof value !== 'number' ? undefined : value}
        aria-valuetext={
          position === null ? undefined : `${valueLabel}, al ${Math.round(position)} % del rango`
        }
        className="relative h-1.5 min-w-8 flex-1 rounded-full bg-surface-muted"
      >
        {position !== null && (
          <span
            aria-hidden="true"
            data-position={position}
            style={{ left: `${position}%` }}
            className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-surface"
          />
        )}
      </div>
      <span className="tabular shrink-0">{highLabel}</span>
    </div>
  );
}
