import { cx } from '@/components/ui';
import Link from 'next/link';
import type { Page } from './lib/history';

/** Números de página que se muestran: la primera, la última y las 2 vecinas de la actual (`null`: hueco). */
export function pageWindow(current: number, total: number): Array<number | null> {
  const wanted = new Set([1, total, current - 2, current - 1, current, current + 1, current + 2]);
  const pages = [...wanted].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  const result: Array<number | null> = [];
  pages.forEach((page, index) => {
    const previous = pages[index - 1];
    if (previous !== undefined && page - previous > 1) {
      // Un hueco de una sola página se escribe entero: un "…" no ahorra nada.
      result.push(page - previous === 2 ? previous + 1 : null);
    }
    result.push(page);
  });
  return result;
}

const ITEM =
  'inline-flex h-9 min-w-9 items-center justify-center rounded-md border px-2.5 text-sm tabular sm:h-8';

export interface PaginationNavProps {
  /** Página mostrada (para saber en qué número estás y cuántas hay). */
  page: Pick<Page<unknown>, 'page' | 'totalPages' | 'total' | 'firstIndex' | 'lastIndex'>;
  /** Enlace de una página (lleva el estado de la URL). */
  hrefFor: (page: number) => string;
  /** Lo que se pagina, en plural ("velas", "filas"). */
  noun?: string;
}

/**
 * Paginación por enlaces: anterior, siguiente y números de página (con `aria-current="page"` en la
 * actual). El número de página va en la URL, así que se puede compartir. Con una sola página solo
 * muestra el recuento.
 */
export function PaginationNav({ page, hrefFor, noun = 'filas' }: PaginationNavProps) {
  const { page: current, totalPages, total, firstIndex, lastIndex } = page;
  const counter = (
    <p className="tabular text-xs text-muted-foreground" aria-live="polite">
      {total === 0 ? `Sin ${noun}` : `Mostrando ${firstIndex}–${lastIndex} de ${total} ${noun}`}
    </p>
  );
  if (totalPages <= 1) return counter;

  return (
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
      {counter}
      <nav aria-label="Paginación" className="flex flex-wrap items-center gap-1">
        {current > 1 ? (
          <Link
            href={hrefFor(current - 1)}
            rel="prev"
            className={cx(ITEM, 'hover:bg-surface-muted')}
          >
            Anterior
          </Link>
        ) : (
          <span aria-disabled="true" className={cx(ITEM, 'opacity-40')}>
            Anterior
          </span>
        )}
        {pageWindow(current, totalPages).map((number, index) =>
          number === null ? (
            <span key={`gap-${index}`} aria-hidden="true" className="px-1 text-muted-foreground">
              …
            </span>
          ) : (
            <Link
              key={number}
              href={hrefFor(number)}
              aria-current={number === current ? 'page' : undefined}
              aria-label={`Página ${number}`}
              className={cx(
                ITEM,
                number === current
                  ? 'border-accent bg-accent text-accent-foreground'
                  : 'hover:bg-surface-muted',
              )}
            >
              {number}
            </Link>
          ),
        )}
        {current < totalPages ? (
          <Link
            href={hrefFor(current + 1)}
            rel="next"
            className={cx(ITEM, 'hover:bg-surface-muted')}
          >
            Siguiente
          </Link>
        ) : (
          <span aria-disabled="true" className={cx(ITEM, 'opacity-40')}>
            Siguiente
          </span>
        )}
      </nav>
    </div>
  );
}
