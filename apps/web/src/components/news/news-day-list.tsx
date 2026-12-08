'use client';

import type { NewsItem } from '@invertir/shared';
import { useId, useMemo } from 'react';
import { DEFAULT_TIME_ZONE } from '@/lib/format';
import { groupNewsByDay } from '@/lib/news/group-by-day';
import { useNow } from '@/lib/news/use-now';
import { useIsClient } from '@/lib/use-is-client';
import { NewsListItem } from './news-item';
import { browserTimeZone } from './news-time';

/**
 * Las noticias agrupadas por día LOCAL ("Hoy", "Ayer", "viernes 4 de diciembre"), de la más
 * reciente a la más antigua. El día depende de la zona horaria del navegador, que el servidor no
 * conoce: el HTML del servidor y la hidratación agrupan en UTC y con la fecha completa, y ya montado
 * en el navegador pasa a la zona local y a "Hoy"/"Ayer" (mismo mecanismo que `LocalTime`).
 */
export function NewsDayList({
  items,
  showCategory = false,
  headingLevel = 'h2',
}: {
  items: readonly NewsItem[];
  /** Etiqueta cada noticia con su categoría (en la lista de "Todas"). */
  showCategory?: boolean;
  /** Nivel de los encabezados de día: `h2` (por defecto) o `h3` dentro de otra sección. */
  headingLevel?: 'h2' | 'h3';
}) {
  const baseId = useId();
  const isClient = useIsClient();
  const now = useNow();
  const timeZone = isClient ? browserTimeZone() : DEFAULT_TIME_ZONE;
  const groups = useMemo(
    () => groupNewsByDay(items, { timeZone, now: now === null ? null : new Date(now) }),
    [items, timeZone, now],
  );
  const Heading = headingLevel;

  return (
    <div className="space-y-5">
      {groups.map((group) => {
        const headingId = `${baseId}-${group.key}`;
        return (
          <section key={group.key} aria-labelledby={headingId}>
            <Heading
              id={headingId}
              className="border-b pb-1.5 text-sm font-semibold text-muted-foreground"
            >
              {group.label}
            </Heading>
            <ul className="divide-y">
              {group.items.map((item) => (
                <NewsListItem key={item.id} item={item} showCategory={showCategory} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
