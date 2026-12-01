import type { HTMLAttributes } from 'react';
import { cx } from './cx';

const VARIANTS = {
  neutral: 'border bg-surface-muted text-muted-foreground',
  info: 'border border-accent/30 bg-accent/10 text-accent',
  positive: 'border border-positive/30 bg-positive/10 text-positive',
  negative: 'border border-negative/30 bg-negative/10 text-negative',
  warning: 'border border-warning/30 bg-warning/10 text-warning',
} as const;

export type BadgeVariant = keyof typeof VARIANTS;

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  /** Color: `neutral` (por defecto), `info`, `positive`, `negative` o `warning`. */
  variant?: BadgeVariant;
}

/** Etiqueta pequeña para estados y categorías ("Próximamente", "Retraso 15 min", "ETF"). */
export function Badge({ variant = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}
