import { SCREENER_DEFAULT_VIEW, SCREENER_VIEWS, type ScreenerQuery } from '@invertir/shared';
import Link from 'next/link';
import { cx } from '@/components/ui';
import { viewHref } from '@/lib/screener/href';
import { VIEW_LABELS } from './columns';
import { PILL, PILL_ACTIVE, PILL_IDLE } from './shortcuts';

/**
 * Las vistas de la tabla (Resumen, Fundamentales, Técnico y Rendimiento) como enlaces que cambian
 * `vista` en la URL y conservan los filtros y el orden. Pasan a la línea siguiente si no caben.
 */
export function ViewTabs({ query }: { query: ScreenerQuery }) {
  const active = query.view ?? SCREENER_DEFAULT_VIEW;
  return (
    <nav aria-label="Vistas de la tabla">
      <ul className="flex flex-wrap gap-2">
        {SCREENER_VIEWS.map((view) => (
          <li key={view}>
            <Link
              href={viewHref(query, view)}
              scroll={false}
              aria-current={view === active ? 'page' : undefined}
              className={cx(PILL, view === active ? PILL_ACTIVE : PILL_IDLE)}
            >
              {VIEW_LABELS[view]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
