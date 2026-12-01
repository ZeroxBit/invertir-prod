import type { HTMLAttributes } from 'react';
import { cx } from './cx';

/**
 * Marcador de posición mientras cargan los datos. Dale el tamaño con clases (`h-4 w-24`). Es
 * decorativo (`aria-hidden`); marca el contenedor que carga con `aria-busy="true"`. La animación
 * se desactiva si el usuario prefiere menos movimiento.
 */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cx('rounded bg-surface-muted motion-safe:animate-pulse', className)}
      {...props}
    />
  );
}
