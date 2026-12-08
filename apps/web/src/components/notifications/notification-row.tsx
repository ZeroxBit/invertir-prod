import type { NotificationItem } from '@invertir/shared';
import Link from 'next/link';
import { Badge, cx } from '@/components/ui';
import { notificationDetail, notificationTitle } from '@/lib/alerts/status';
import { instrumentHref } from '@/lib/links';
import { LocalTime } from '@/lib/local-time';

export interface NotificationRowProps {
  item: NotificationItem;
  /** Se llama al abrir la ficha del instrumento desde el aviso (para marcarlo leído y cerrar el panel). */
  onOpen?: (item: NotificationItem) => void;
  className?: string;
}

/**
 * Un aviso de alerta disparada: qué se cumplió, a qué precio, cuándo y un enlace a la ficha. Lo que
 * está sin leer lo dice con texto ("Sin leer") y con un punto, no solo con el color. Un aviso con
 * precio simulado lo dice siempre ("precio simulado").
 */
export function NotificationRow({ item, onOpen, className }: NotificationRowProps) {
  const unread = item.readAt === null;
  return (
    <li className={cx('relative', className)} data-unread={unread}>
      <Link
        href={instrumentHref(item.data.symbol)}
        onClick={() => onOpen?.(item)}
        className="flex items-start gap-3 px-4 py-3 hover:bg-surface-muted/60"
      >
        <span
          aria-hidden="true"
          className={cx(
            'mt-1.5 size-2 shrink-0 rounded-full',
            unread ? 'bg-accent' : 'border border-muted-foreground/50',
          )}
        />
        <span className="min-w-0 flex-1">
          {unread && <span className="sr-only">Sin leer. </span>}
          <span className={cx('block text-sm break-words', unread && 'font-semibold')}>
            {notificationTitle(item)}
          </span>
          <span className="mt-0.5 block text-sm text-muted-foreground">
            {notificationDetail(item)}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <LocalTime iso={item.createdAt} />
            {item.simulated && (
              <Badge variant="warning" aria-hidden="true">
                Simulado
              </Badge>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}
