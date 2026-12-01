import type {
  HTMLAttributes,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from 'react';
import { cx } from './cx';

export interface TableProps extends TableHTMLAttributes<HTMLTableElement> {
  /** Título de la tabla para lectores de pantalla (se renderiza como `<caption>` oculto). */
  caption?: string;
  /** Filas más compactas, para listas largas. */
  dense?: boolean;
  /** Clases del contenedor que da el desplazamiento horizontal. */
  wrapperClassName?: string;
}

/**
 * Tabla de datos. Va dentro de un contenedor con desplazamiento horizontal para que no rompa la
 * maquetación en el móvil. Úsala con `THead`, `TBody`, `Tr`, `Th` y `Td`.
 *
 * El contenedor es `relative` a propósito: los textos `sr-only` de las celdas (por ejemplo, el
 * "Sube:" de `PriceChange`) llevan `position: absolute`. Sin un ancestro posicionado dentro del
 * contenedor con scroll se colocan respecto a uno más lejano, caen fuera de la tabla y ensanchan
 * la página en el móvil.
 */
export function Table({
  caption,
  dense = false,
  className,
  wrapperClassName,
  children,
  ...props
}: TableProps) {
  return (
    <div className={cx('relative w-full overflow-x-auto', wrapperClassName)}>
      <table
        className={cx(
          'w-full border-collapse text-sm',
          dense ? '[&_td]:py-1 [&_th]:py-1.5' : '',
          className,
        )}
        {...props}
      >
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  );
}

export function THead({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cx('border-b bg-surface-muted/50', className)} {...props} />;
}

export function TBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cx('divide-y', className)} {...props} />;
}

export interface TrProps extends HTMLAttributes<HTMLTableRowElement> {
  /** Resalta la fila al pasar el ratón (para filas que enlazan a otra página). */
  hoverable?: boolean;
}

export function Tr({ hoverable = false, className, ...props }: TrProps) {
  return <tr className={cx(hoverable && 'hover:bg-surface-muted/60', className)} {...props} />;
}

export interface ThProps extends ThHTMLAttributes<HTMLTableCellElement> {
  /** Columna de cifras: alineada a la derecha. */
  numeric?: boolean;
}

/** Cabecera de columna (`scope="col"` por defecto). */
export function Th({ numeric = false, scope = 'col', className, ...props }: ThProps) {
  return (
    <th
      scope={scope}
      className={cx(
        'px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground',
        numeric ? 'text-right' : 'text-left',
        className,
      )}
      {...props}
    />
  );
}

export interface TdProps extends TdHTMLAttributes<HTMLTableCellElement> {
  /** Celda de cifras: alineada a la derecha, con dígitos tabulares y sin partir la línea. */
  numeric?: boolean;
}

export function Td({ numeric = false, className, ...props }: TdProps) {
  return (
    <td
      className={cx('px-3 py-2', numeric && 'tabular text-right whitespace-nowrap', className)}
      {...props}
    />
  );
}
