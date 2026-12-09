import Link from 'next/link';
import type { ThHTMLAttributes } from 'react';
import { cx } from './cx';
import { Th } from './table';

/** Dirección de una columna ordenada. */
export type SortableDirection = 'asc' | 'desc';

interface SortableThBase extends Omit<ThHTMLAttributes<HTMLTableCellElement>, 'children'> {
  /** Texto de la cabecera. */
  children: string;
  /** Columna de cifras: alineada a la derecha. */
  numeric?: boolean;
  /** `true` si la tabla está ordenada por esta columna. */
  active: boolean;
  /** Dirección del orden; solo se usa si la columna está activa. */
  direction?: SortableDirection;
}

/** Cabecera que se pulsa como botón (el orden vive en el estado del componente). */
interface SortableThButton extends SortableThBase {
  onSort: () => void;
  href?: never;
  scroll?: never;
}

/** Cabecera que es un enlace (el orden vive en la URL). */
interface SortableThLink extends SortableThBase {
  href: string;
  /** Si el enlace desplaza la página al principio al navegar (por defecto, no). */
  scroll?: boolean;
  onSort?: never;
}

export type SortableThProps = SortableThButton | SortableThLink;

const CONTROL =
  'inline-flex cursor-pointer items-center gap-1 rounded text-xs font-medium whitespace-nowrap hover:text-foreground';

/**
 * Cabecera de columna ordenable de una tabla. Lleva `aria-sort` cuando es la columna activa y una
 * flecha (decorativa) con la dirección. Con `onSort` es un botón; con `href`, un enlace (el orden en
 * la URL, que se puede compartir y funciona sin JavaScript).
 */
export function SortableTh({
  children,
  numeric = true,
  active,
  direction = 'asc',
  onSort,
  href,
  scroll = false,
  className,
  ...props
}: SortableThProps) {
  const classes = cx(CONTROL, active ? 'text-foreground' : 'text-muted-foreground');
  const content = (
    <>
      {children}
      <span aria-hidden="true" className="w-2.5 text-[0.65rem]">
        {active ? (direction === 'asc' ? '▲' : '▼') : ''}
      </span>
    </>
  );

  return (
    <Th
      numeric={numeric}
      className={className}
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : undefined}
      {...props}
    >
      {href !== undefined ? (
        <Link href={href} scroll={scroll} className={classes}>
          {content}
        </Link>
      ) : (
        <button type="button" onClick={onSort} className={classes}>
          {content}
        </button>
      )}
    </Th>
  );
}
