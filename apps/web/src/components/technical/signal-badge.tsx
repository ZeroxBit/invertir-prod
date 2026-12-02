import { SIGNAL_LABELS, type Signal } from '@invertir/shared';
import { Badge, cx } from '@/components/ui';
import { SIGNAL_BADGE_VARIANT, SIGNAL_MARK, isStrongSignal } from './lib/signals';

export interface SignalBadgeProps {
  /** Señal a mostrar; `null` muestra `fallback` (por defecto "Sin datos"). */
  signal: Signal | null;
  fallback?: string;
  className?: string;
}

/**
 * Insignia de una señal técnica. El color (verde, rojo o gris) siempre va con el texto de la señal
 * y con una marca (▲▲, ▲, –, ▼, ▼▼), y las señales "fuertes" van en negrita.
 */
export function SignalBadge({ signal, fallback = 'Sin datos', className }: SignalBadgeProps) {
  if (signal === null) {
    return (
      <Badge className={cx('border-dashed', className)} data-signal="none">
        {fallback}
      </Badge>
    );
  }
  return (
    <Badge
      variant={SIGNAL_BADGE_VARIANT[signal]}
      className={cx('gap-1', isStrongSignal(signal) && 'font-bold', className)}
      data-signal={signal}
    >
      <span aria-hidden="true" className="text-[0.6rem] leading-none">
        {SIGNAL_MARK[signal]}
      </span>
      {SIGNAL_LABELS[signal]}
    </Badge>
  );
}
