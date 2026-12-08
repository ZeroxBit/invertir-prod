import type { ReactNode } from 'react';

/** Fila de la lista de datos clave: etiqueta a la izquierda y valor (en cifras tabulares) a la derecha. */
export function KeyStatsRow({
  label,
  wide = false,
  children,
}: {
  label: string;
  /** El valor es una barra de rango: va debajo de la etiqueta, a todo el ancho. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        wide ? 'flex flex-col gap-1.5 py-2.5' : 'flex items-baseline justify-between gap-4 py-2.5'
      }
    >
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className={`tabular min-w-0 text-sm font-medium ${wide ? '' : 'text-right'}`}>
        {children}
      </dd>
    </div>
  );
}
