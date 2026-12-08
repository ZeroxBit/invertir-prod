import { slugToSymbol } from '@invertir/shared';
import type { Metadata } from 'next';
import { SectionHeader } from '@/components/fundamentals/section-header';
import { NewsFeed } from '@/components/news/news-feed';
import { NEWS_PAGE_SIZE } from '@/lib/news/constants';
import { loadInstrumentNews } from '@/lib/news/load';
import { loadInstrument } from '../instrument';

type NoticiasPageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: NoticiasPageProps): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Noticias de ${symbol}` : 'Noticias' };
}

/**
 * Pestaña "Noticias" de la ficha (`/instrumento/<slug>/noticias`), para todos los tipos de
 * instrumento. Según `scope` son las del propio valor, las de un ETF de EE.UU. parecido (ETF
 * irlandeses) o las de actualidad general, cripto o divisas; la lista lo dice. La primera página se
 * pide en el servidor y, si la API falla, la lista lo explica y deja reintentar sin romper la ficha.
 */
export default async function NoticiasPage({ params }: NoticiasPageProps) {
  const { slug } = await params;
  const instrument = await loadInstrument(slug);
  const { symbol } = instrument;
  const initial = await loadInstrumentNews(symbol, { limit: NEWS_PAGE_SIZE });

  return (
    <div className="max-w-4xl space-y-4">
      <SectionHeader title="Noticias">
        Titulares de medios internacionales, en inglés: se abren en la web de cada medio.
      </SectionHeader>
      <NewsFeed
        key={symbol}
        source={{ kind: 'instrument', symbol }}
        initial={initial}
        subject={`de ${symbol}`}
        headingLevel="h3"
      />
      <p className="text-xs text-muted-foreground">Noticias: Finnhub y el medio de cada titular.</p>
    </div>
  );
}
