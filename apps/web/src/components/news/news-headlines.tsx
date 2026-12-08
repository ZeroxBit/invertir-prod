'use client';

import Link from 'next/link';
import { Section, cx } from '@/components/ui';
import type { NewsPage } from '@/lib/news/types';
import { useNewsFeed } from '@/lib/news/use-news-feed';
import { fetchPageOf, feedKeyOf, type NewsSource } from './news-feed';
import { NewsListItem } from './news-item';
import { NewsLoading } from './news-states';

export interface NewsHeadlinesProps {
  source: NewsSource;
  /** Primera página (de `limit` noticias), ya pedida en el servidor. */
  initial: NewsPage;
  /** Cuántos titulares se muestran. */
  limit: number;
  /** Título del bloque ("Noticias" en la portada, "Noticias recientes" en el resumen). */
  title: string;
  /** A dónde lleva "Ver todas las noticias". */
  href: string;
  /** Id de la sección (para enlazarla y etiquetarla). */
  id: string;
  /** Titulares en dos columnas en pantallas anchas. */
  twoColumns?: boolean;
  /** Nivel del encabezado: `h2` (por defecto) o `h3`. */
  headingLevel?: 'h2' | 'h3';
  className?: string;
}

/**
 * Bloque de titulares sueltos (sin resumen) con el medio y la hora, y el enlace "Ver todas las
 * noticias". Sin noticias y sin ninguna descarga en marcha no pinta nada (ni el título); si hay una
 * en marcha, "Buscando noticias…" hasta que lleguen (sondeo de `useNewsFeed`).
 */
export function NewsHeadlines({
  source,
  initial,
  limit,
  title,
  href,
  id,
  twoColumns = false,
  headingLevel,
  className,
}: NewsHeadlinesProps) {
  const feed = useNewsFeed({
    feedKey: feedKeyOf(source),
    initial,
    fetchPage: fetchPageOf(source, limit),
  });
  const items = feed.items.slice(0, limit);
  const waiting = items.length === 0 && feed.busy && !feed.slow;
  if (items.length === 0 && !waiting) return null;

  return (
    <Section
      id={id}
      title={title}
      headingLevel={headingLevel}
      className={className}
      action={
        <Link href={href} className="font-medium text-accent hover:underline">
          Ver todas las noticias
        </Link>
      }
    >
      <div className="rounded-lg border bg-surface px-3 sm:px-4">
        {waiting ? (
          <NewsLoading rows={Math.min(limit, 3)} summary={false} className="py-3" />
        ) : (
          <ul className={cx(twoColumns && 'lg:grid lg:grid-cols-2 lg:gap-x-8')}>
            {items.map((item, index) => (
              <NewsListItem
                key={item.id}
                item={item}
                showSummary={false}
                timeFormat="datetime"
                className={cx(
                  'border-t first:border-t-0',
                  // Con dos columnas, los dos primeros titulares están en la primera fila.
                  twoColumns && index === 1 && 'lg:border-t-0',
                )}
              />
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
