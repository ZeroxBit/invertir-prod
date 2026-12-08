import type { NewsFeedCategory } from '@invertir/shared';
import Link from 'next/link';
import { cx } from '@/components/ui';
import { NEWS_FILTERS, newsHref } from '@/lib/news/categories';

/**
 * Filtro de la página de noticias en forma de enlaces (el estado vive en la URL, `?categoria=`):
 * "Todas" y una opción por categoría. La activa lleva `aria-current="true"`. Las opciones pasan a la
 * línea siguiente si no caben (en el móvil no hay desplazamiento horizontal).
 */
export function NewsFilters({ active }: { active: NewsFeedCategory | undefined }) {
  const items = [
    { label: 'Todas', category: undefined },
    ...NEWS_FILTERS.map((filter) => ({ label: filter.label, category: filter.category })),
  ];
  return (
    <nav aria-label="Categoría de las noticias">
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => {
          const current = item.category === active;
          return (
            <li key={item.label}>
              <Link
                href={newsHref(item.category)}
                aria-current={current ? 'true' : undefined}
                scroll={false}
                className={cx(
                  'inline-flex rounded-full border px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
                  current
                    ? 'border-accent bg-accent text-accent-foreground'
                    : 'bg-surface text-muted-foreground hover:bg-surface-muted hover:text-foreground',
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
