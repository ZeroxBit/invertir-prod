'use client';

import {
  SAVED_SCREENS_MAX,
  serializeScreenerParams,
  type SavedScreen,
  type ScreenerQuery,
} from '@invertir/shared';
import Link from 'next/link';
import { useId } from 'react';
import { cx } from '@/components/ui';
import { hrefFromParams } from '@/lib/screener/href';
import type { SavedScreens } from '@/lib/screener/use-saved-screens';

const ICON_BUTTON =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-surface-muted hover:text-foreground';

function PencilIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" />
    </svg>
  );
}

export interface SavedScreensListProps {
  /** Estado de los filtros guardados (de `useSavedScreens`). */
  saved: SavedScreens;
  /** La consulta de la URL: el filtro cuyos parámetros son iguales a ella se resalta. */
  query: ScreenerQuery;
  onRename: (screen: SavedScreen) => void;
  onDelete: (screen: SavedScreen) => void;
}

/**
 * «Mis filtros»: los filtros guardados como enlaces (cada uno lleva a su consulta), con «Renombrar» y
 * «Borrar». Se resalta (`aria-current`) el que coincide con la URL de ahora. Si la lista no se pudo
 * cargar lo dice, con «Reintentar»; el resto de la página no depende de ella.
 */
export function SavedScreensList({ saved, query, onRename, onDelete }: SavedScreensListProps) {
  const headingId = useId();
  const current = serializeScreenerParams(query);
  const { items, failed, loading } = saved;

  return (
    <section aria-labelledby={headingId} className="rounded-lg border bg-surface p-4">
      <h2 id={headingId} className="text-sm font-semibold">
        Mis filtros
        {items !== null && items.length > 0 && (
          <span className="ml-1.5 font-normal text-muted-foreground">
            ({items.length} de {SAVED_SCREENS_MAX})
          </span>
        )}
      </h2>

      {failed && (
        <div role="status" className="mt-2 space-y-1.5 text-sm text-muted-foreground">
          <p>No se pudieron cargar tus filtros guardados.</p>
          <button
            type="button"
            onClick={saved.reload}
            disabled={loading}
            className="cursor-pointer font-medium text-accent hover:underline disabled:cursor-wait disabled:opacity-60"
          >
            {loading ? 'Reintentando…' : 'Reintentar'}
          </button>
        </div>
      )}

      {items !== null && items.length === 0 && !failed && (
        <p className="mt-2 text-sm text-muted-foreground">
          Todavía no has guardado ningún filtro. Pulsa «Guardar filtro» para guardar el de ahora.
        </p>
      )}

      {items !== null && items.length > 0 && (
        <ul className="mt-2 space-y-1">
          {items.map((item) => {
            const active = item.params === current;
            return (
              <li
                key={item.id}
                className={cx(
                  'flex items-center gap-1 rounded-md border border-transparent pl-2',
                  active && 'border-accent/40 bg-accent/10',
                )}
              >
                <Link
                  href={hrefFromParams(item.params)}
                  scroll={false}
                  aria-current={active ? 'true' : undefined}
                  title={item.name}
                  className={cx(
                    'min-w-0 flex-1 truncate py-1.5 text-sm hover:underline',
                    active ? 'font-semibold text-foreground' : 'text-accent',
                  )}
                >
                  {item.name}
                </Link>
                <button
                  type="button"
                  className={ICON_BUTTON}
                  aria-label={`Renombrar ${item.name}`}
                  title="Renombrar"
                  onClick={() => onRename(item)}
                >
                  <PencilIcon />
                </button>
                <button
                  type="button"
                  className={ICON_BUTTON}
                  aria-label={`Borrar ${item.name}`}
                  title="Borrar"
                  onClick={() => onDelete(item)}
                >
                  <TrashIcon />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
