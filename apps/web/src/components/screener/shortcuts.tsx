import { serializeScreenerParams, type ScreenerQuery } from '@invertir/shared';
import Link from 'next/link';
import { cx } from '@/components/ui';
import { screenerHref } from '@/lib/screener/href';
import { SCREENER_SHORTCUTS } from '@/lib/screener/shortcuts';

export const PILL =
  'inline-flex rounded-full border px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors';
export const PILL_IDLE =
  'bg-surface text-muted-foreground hover:bg-surface-muted hover:text-foreground';
export const PILL_ACTIVE = 'border-accent bg-accent text-accent-foreground';

/**
 * Atajos de un clic: enlaces a una consulta ya hecha (escrita con `serializeScreenerParams`). Cada uno
 * reemplaza los filtros actuales. El que coincide con la URL de ahora lleva `aria-current`.
 */
export function Shortcuts({ query }: { query: ScreenerQuery }) {
  const current = serializeScreenerParams(query);
  return (
    <nav aria-label="Atajos">
      {/*
        En el móvil los atajos van en una sola fila que se desplaza dentro de la propia lista (la
        página no se desplaza): en varias filas ocupaban media pantalla antes de ver la tabla.
      */}
      <ul className="-my-1 flex items-center gap-2 overflow-x-auto py-1 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible [&::-webkit-scrollbar]:hidden">
        <li className="shrink-0 text-sm text-muted-foreground">Atajos:</li>
        {SCREENER_SHORTCUTS.map((shortcut) => {
          const active = serializeScreenerParams(shortcut.query) === current;
          return (
            <li key={shortcut.id} className="shrink-0">
              <Link
                href={screenerHref(shortcut.query)}
                scroll={false}
                title={shortcut.title}
                aria-current={active ? 'true' : undefined}
                className={cx(PILL, active ? PILL_ACTIVE : PILL_IDLE)}
              >
                {shortcut.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
