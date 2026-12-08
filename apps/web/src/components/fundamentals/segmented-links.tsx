import Link from 'next/link';
import { cx } from '@/components/ui';

export interface SegmentedItem {
  label: string;
  href: string;
  active: boolean;
}

/**
 * Selector de varias opciones en forma de enlaces (el estado vive en la URL): la activa lleva
 * `aria-current="true"`. Se usa para el estado financiero y para el periodo.
 */
export function SegmentedLinks({
  label,
  items,
}: {
  /** Nombre de la navegación para lectores de pantalla ("Estado financiero"). */
  label: string;
  items: readonly SegmentedItem[];
}) {
  return (
    <nav aria-label={label} className="relative max-w-full overflow-x-auto rounded-lg">
      <ul className="inline-flex rounded-lg border bg-surface-muted p-0.5">
        {items.map((item) => (
          <li key={item.label}>
            <Link
              href={item.href}
              aria-current={item.active ? 'true' : undefined}
              scroll={false}
              className={cx(
                'inline-flex rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
                item.active
                  ? 'bg-surface text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
