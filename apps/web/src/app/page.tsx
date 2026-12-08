import type { Metadata } from 'next';
import type { MarketOverview } from '@invertir/shared';
import { Suspense } from 'react';
import { MarketsError } from '@/components/markets/markets-error';
import { MarketsOverview } from '@/components/markets/markets-overview';
import { MarketNewsBlock, requestHomeNews } from '@/components/news/news-blocks';
import { getMarketOverview, isApiError } from '@/lib/api';
import { loadFavorites } from '@/lib/favorites/server';

export const metadata: Metadata = { title: 'Mercados' };

/**
 * Portada: favoritos, índices, movers, titulares de noticias y una tabla por sección, con
 * cotizaciones en vivo.
 */
export default async function HomePage() {
  // Los favoritos se piden a la vez que la portada; si fallan, la portada sigue sin ellos (la
  // sección muestra un error pequeño) y `loadFavorites` nunca lanza por un fallo de la API.
  const favoritesRequest = loadFavorites();
  // Si la portada falla se vuelve antes de esperarlos: que su error no quede sin atender.
  favoritesRequest.catch(() => undefined);
  // Las noticias se piden a la vez que todo lo demás y llegan en streaming (dentro de `<Suspense>`):
  // nunca retrasan la portada ni la rompen (`requestHomeNews` no lanza).
  const newsRequest = requestHomeNews();
  let overview: MarketOverview;
  try {
    // Tiempo de espera corto: con la API colgada el usuario ve antes el estado de error.
    overview = await getMarketOverview({ cache: 'no-store', timeoutMs: 5_000 });
  } catch (error) {
    // Una API caída o lenta no debe romper la página; cualquier otro error es un fallo de
    // programación y debe llegar al límite de errores de Next.
    if (isApiError(error)) return <MarketsError />;
    throw error;
  }
  return (
    <MarketsOverview
      overview={overview}
      favorites={await favoritesRequest}
      news={
        <Suspense fallback={null}>
          <MarketNewsBlock request={newsRequest} />
        </Suspense>
      }
    />
  );
}
