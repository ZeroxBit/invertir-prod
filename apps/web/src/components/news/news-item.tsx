import type { NewsItem } from '@invertir/shared';
import { Badge, cx } from '@/components/ui';
import { ExternalLinkIcon } from '@/components/icons';
import { CATEGORY_LABELS } from '@/lib/news/categories';
import { safeHttpUrl } from '@/lib/news/safe-url';
import { NewsTime, type NewsTimeFormat } from './news-time';

export interface NewsListItemProps {
  item: NewsItem;
  /** Muestra el resumen (hasta 2 líneas). Los titulares sueltos de la portada y el resumen no lo llevan. */
  showSummary?: boolean;
  /** Etiqueta con la categoría de la noticia (en la lista de "Todas"). */
  showCategory?: boolean;
  /** `time` (`14:35`, bajo un encabezado de día) o `datetime` (`4 dic, 14:35`). */
  timeFormat?: NewsTimeFormat;
  className?: string;
}

/** Palabras como mucho de la última (con el icono) que se mantienen juntas en una línea. */
const GLUED_TAIL_MAX_LENGTH = 24;

/**
 * El titular de un enlace, con el icono de enlace externo pegado a su última palabra: así el icono
 * nunca se queda solo en una línea. Si la última palabra es larguísima no se pega (no podría partirse
 * y desbordaría el móvil).
 */
function LinkedHeadline({ text }: { text: string }) {
  const split = text.lastIndexOf(' ') + 1;
  const glued = text.length - split <= GLUED_TAIL_MAX_LENGTH;
  const head = glued ? text.slice(0, split) : text;
  const tail = glued ? text.slice(split) : '';
  const icon = (
    <ExternalLinkIcon
      width={14}
      height={14}
      className="ml-1 inline-block align-[-0.125em] text-muted-foreground"
    />
  );
  return (
    <span lang="en" className="font-medium">
      {head}
      {glued ? (
        <span className="whitespace-nowrap">
          {tail}
          {icon}
        </span>
      ) : (
        icon
      )}
    </span>
  );
}

/**
 * Una noticia en una lista: el titular como enlace al original (en otra pestaña), el medio, la hora
 * y, si se pide, el resumen. Sin imágenes. Solo se enlaza si la URL es `http(s)`; si no, el titular
 * es texto. Los textos de la noticia están en inglés (`lang="en"`).
 */
export function NewsListItem({
  item,
  showSummary = true,
  showCategory = false,
  timeFormat = 'time',
  className,
}: NewsListItemProps) {
  const href = safeHttpUrl(item.url);

  return (
    <li className={cx('min-w-0 py-3', className)}>
      <p className="leading-snug wrap-anywhere">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="text-foreground hover:text-accent hover:underline"
          >
            <LinkedHeadline text={item.headline} />
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        ) : (
          <span lang="en" className="font-medium">
            {item.headline}
          </span>
        )}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {showCategory && <Badge>{CATEGORY_LABELS[item.category]}</Badge>}
        {/* El punto va pegado al medio: con un nombre largo que se parte no queda al inicio de una línea. */}
        <span className="min-w-0 wrap-anywhere">
          <span className="font-medium">{item.source}</span>
          <span aria-hidden="true" className="ml-2">
            ·
          </span>
        </span>
        <NewsTime iso={item.publishedAt} variant={timeFormat} />
      </p>
      {showSummary && item.summary && (
        <p lang="en" className="mt-1 line-clamp-2 text-sm text-muted-foreground wrap-anywhere">
          {item.summary}
        </p>
      )}
    </li>
  );
}
