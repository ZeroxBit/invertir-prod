'use client';

import { NEWS_RETENTION_DAYS, type NewsFeedCategory } from '@invertir/shared';
import { getInstrumentNews, getNews } from '@/lib/api';
import { NEWS_PAGE_SIZE } from '@/lib/news/constants';
import { STALE_AFTER_MINUTES, describeAge, minutesSince } from '@/lib/news/age';
import type { FetchNewsPage, NewsPage } from '@/lib/news/types';
import { useNewsFeed } from '@/lib/news/use-news-feed';
import { useNow } from '@/lib/news/use-now';
import { Card } from '@/components/ui';
import { NewsDayList } from './news-day-list';
import { LoadMore, NewsInlineNote, NewsLoading, NewsNotice, RetryNewsButton } from './news-states';
import { ScopeNote } from './scope-note';

/** De dónde salen las noticias: las generales (de una categoría o de todas) o las de un instrumento. */
export type NewsSource =
  { kind: 'market'; category?: NewsFeedCategory } | { kind: 'instrument'; symbol: string };

/** Identifica una lista de noticias: una respuesta de otra lista no se mezcla con ella. */
export function feedKeyOf(source: NewsSource): string {
  return source.kind === 'market'
    ? `market:${source.category ?? 'todas'}`
    : `instrument:${source.symbol}`;
}

/** Pide una página de noticias de `source` (la primera si no hay cursor). */
export function fetchPageOf(source: NewsSource, limit: number): FetchNewsPage {
  return (cursor, signal) =>
    source.kind === 'market'
      ? getNews({ category: source.category, limit, cursor }, { signal })
      : getInstrumentNews(source.symbol, { limit, cursor }, { signal });
}

/** "Actualizado hace 12 min" y, si hace más de media hora, el aviso de que no se actualizan. */
function Freshness({ updatedAt, busy }: { updatedAt: string | null; busy: boolean }) {
  const now = useNow();
  // Hasta montarse en el navegador no se sabe qué hora es: no se pinta nada (como el servidor).
  if (updatedAt === null || now === null) return null;
  const minutes = minutesSince(updatedAt, now);
  if (minutes === null) return null;
  const stale = minutes >= STALE_AFTER_MINUTES && !busy;

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Actualizado <time dateTime={updatedAt}>{describeAge(minutes)}</time>
      </p>
      {stale && (
        <Card role="alert" padding="sm" className="border-warning/40 bg-warning/10 text-sm">
          Las noticias no se están actualizando: el worker, el servicio que descarga los datos,
          parece no estar en marcha.
        </Card>
      )}
    </div>
  );
}

export interface NewsFeedProps {
  source: NewsSource;
  /** Primera página, ya pedida en el servidor; `null` si la API no respondió. */
  initial: NewsPage | null;
  /**
   * Cómo se nombran las noticias tras "noticias" en el estado vacío: "No hay noticias {subject} en
   * los últimos 30 días." (`generales`, `de cripto`, `de AAPL`). Sin él, "No hay noticias en los
   * últimos 30 días."
   */
  subject?: string;
  /** Nivel de los encabezados de día: `h2` (por defecto) o `h3` si la lista va bajo otro `h2`. */
  headingLevel?: 'h2' | 'h3';
  /** Etiqueta cada noticia con su categoría (en la lista de "Todas"). */
  showCategory?: boolean;
  /** Muestra "Actualizado hace X min" y el aviso de descarga parada (en las generales). */
  showFreshness?: boolean;
}

/**
 * Lista de noticias con todos sus estados: carga, error, vacío y paginación. Todo lo hace
 * `useNewsFeed` (sondeo mientras se descargan, refresco cada 5 min, "Cargar más" con cursor). Pon
 * `key` con la categoría o el símbolo al usarla, para empezar de cero al cambiar de lista.
 */
export function NewsFeed({
  source,
  initial,
  subject,
  headingLevel = 'h2',
  showCategory = false,
  showFreshness = false,
}: NewsFeedProps) {
  const feedKey = feedKeyOf(source);
  // `useNewsFeed` lee siempre la última función: no hace falta que sea estable.
  const feed = useNewsFeed({ feedKey, initial, fetchPage: fetchPageOf(source, NEWS_PAGE_SIZE) });
  const { items, loadState } = feed;

  const scopeNote =
    source.kind === 'instrument' && feed.scope ? (
      <ScopeNote symbol={source.symbol} scope={feed.scope} />
    ) : null;
  const freshness = showFreshness ? (
    <Freshness updatedAt={loadState?.updatedAt ?? null} busy={feed.busy} />
  ) : null;
  const retry = <RetryNewsButton onClick={feed.retry} busy={feed.loadingFirst} />;

  let body;
  if (items.length === 0) {
    if (feed.busy && !feed.slow) {
      body = <NewsLoading />;
    } else if (feed.busy) {
      body = (
        <NewsNotice title="Está tardando más de lo normal" action={retry}>
          Las noticias siguen descargándose. Si el worker no está en marcha, no llegarán.
        </NewsNotice>
      );
    } else if (loadState === null) {
      body = (
        <NewsNotice title="No se pudieron cargar las noticias" role="alert" action={retry}>
          No pudimos obtenerlas en este momento. Es un problema temporal: puedes volver a
          intentarlo.
        </NewsNotice>
      );
    } else if (loadState.status === 'unavailable' || loadState.status === 'error') {
      body = (
        <NewsNotice
          title={
            loadState.status === 'error'
              ? 'No se pudieron descargar las noticias'
              : 'No hay noticias disponibles'
          }
          role={loadState.status === 'error' ? 'alert' : 'status'}
          action={retry}
        >
          {loadState.message ?? 'La fuente no respondió. Volveremos a intentarlo.'}
        </NewsNotice>
      );
    } else if (feed.failed) {
      body = (
        <NewsNotice title="No se pudieron actualizar las noticias" role="alert" action={retry}>
          No pudimos obtenerlas en este momento. Es un problema temporal: puedes volver a
          intentarlo.
        </NewsNotice>
      );
    } else {
      body = (
        <NewsNotice
          title={
            subject
              ? `No hay noticias ${subject} en los últimos ${NEWS_RETENTION_DAYS} días.`
              : `No hay noticias en los últimos ${NEWS_RETENTION_DAYS} días.`
          }
        />
      );
    }
  } else {
    const staleNote =
      loadState?.status === 'error' || feed.failed
        ? 'No se pudieron actualizar las noticias: se muestran las últimas que se descargaron.'
        : loadState?.status === 'unavailable'
          ? (loadState.message ?? 'No se pueden actualizar las noticias ahora.')
          : null;
    body = (
      <>
        {staleNote && <NewsInlineNote>{staleNote}</NewsInlineNote>}
        <NewsDayList items={items} showCategory={showCategory} headingLevel={headingLevel} />
        <LoadMore
          hasMore={feed.hasMore}
          loading={feed.loadingMore}
          failed={feed.moreFailed}
          onLoadMore={feed.loadMore}
          endText={`No hay más: se guardan las noticias de los últimos ${NEWS_RETENTION_DAYS} días.`}
        />
      </>
    );
  }

  return (
    <div className="space-y-4">
      {scopeNote}
      {freshness}
      {body}
    </div>
  );
}
