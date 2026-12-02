import type { TechnicalTimeframe } from '@invertir/shared';
import Link from 'next/link';
import { cx } from '@/components/ui';
import type { SelectorItem } from './lib/selector';
import { technicalHref } from './lib/timeframes';
import { SignalBadge } from './signal-badge';

export interface TimeframeSelectorProps {
  symbol: string;
  /** Temporalidad que se está viendo. */
  active: TechnicalTimeframe;
  items: readonly SelectorItem[];
}

const ITEM_CLASS = 'flex min-w-[5.5rem] flex-col items-start gap-1 rounded-md border px-3 py-2';

/**
 * Selector de temporalidad: un enlace por temporalidad (la activa lleva `aria-current="page"`) con
 * su señal global como insignia de color. Las que no tienen datos van deshabilitadas
 * (`aria-disabled`, sin enlace) y explican el motivo en un texto para lectores de pantalla y en
 * `title`. Si no caben, la lista se desplaza en horizontal.
 */
export function TimeframeSelector({ symbol, active, items }: TimeframeSelectorProps) {
  return (
    <nav aria-label="Temporalidad del análisis" className="relative overflow-x-auto">
      <ul className="flex min-w-max gap-2 pb-1">
        {items.map((item) => {
          const current = item.interval === active ? 'page' : undefined;
          const content = (
            <>
              <span className="text-sm font-medium">{item.label}</span>
              {item.available ? (
                item.overall && <SignalBadge signal={item.overall.signal} />
              ) : (
                <SignalBadge signal={null} fallback="No disponible" />
              )}
            </>
          );
          return (
            <li key={item.interval}>
              {item.available ? (
                <Link
                  href={technicalHref(symbol, item.interval)}
                  aria-current={current}
                  className={cx(
                    ITEM_CLASS,
                    'transition-colors hover:border-accent',
                    current ? 'border-accent bg-accent/10' : 'bg-surface',
                  )}
                >
                  {content}
                </Link>
              ) : (
                <span
                  role="link"
                  aria-disabled="true"
                  aria-current={current}
                  title={item.reason}
                  className={cx(ITEM_CLASS, 'cursor-not-allowed bg-surface-muted opacity-70')}
                >
                  {content}
                  <span className="sr-only">: {item.reason}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
