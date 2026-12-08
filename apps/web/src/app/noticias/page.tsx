import type { Metadata } from 'next';
import { NewsFilters } from '@/components/news/news-filters';
import { NewsFeed } from '@/components/news/news-feed';
import { NEWS_FILTERS, parseNewsCategory } from '@/lib/news/categories';
import { NEWS_PAGE_SIZE } from '@/lib/news/constants';
import { loadMarketNews } from '@/lib/news/load';

export const metadata: Metadata = { title: 'Noticias' };

type NoticiasPageProps = {
  searchParams: Promise<{ categoria?: string | string[] }>;
};

/**
 * Noticias generales (`/noticias`): titulares de medios internacionales, de la más reciente a
 * la más antigua y agrupados por día. El filtro vive en la URL (`?categoria=generales|cripto|divisas|
 * fusiones`; un valor desconocido equivale a "Todas") y la primera página se pide en el servidor.
 */
export default async function NoticiasPage({ searchParams }: NoticiasPageProps) {
  const { categoria } = await searchParams;
  const category = parseNewsCategory(categoria);
  const filter = NEWS_FILTERS.find((item) => item.category === category);
  const initial = await loadMarketNews({ category, limit: NEWS_PAGE_SIZE });

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Noticias</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Los titulares son de medios internacionales, en inglés, y se abren en la web de cada
          medio.
        </p>
      </header>
      <NewsFilters active={category} />
      <div className="max-w-4xl space-y-6">
        <NewsFeed
          key={category ?? 'todas'}
          source={{ kind: 'market', category }}
          initial={initial}
          subject={filter?.empty}
          showCategory={category === undefined}
          showFreshness
        />
        <p className="text-xs leading-relaxed text-muted-foreground">
          Noticias: Finnhub y el medio de cada titular. Aquí solo se guardan el titular, el medio,
          la hora y un resumen corto; el artículo completo está en la web del medio.
        </p>
      </div>
    </div>
  );
}
