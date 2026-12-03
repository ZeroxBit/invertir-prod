import type { Metadata } from 'next';
import type { MarketOverview } from '@invertir/shared';
import { getMarketOverview, isApiError } from '@/lib/api';
import { loadFavorites } from '@/lib/favorites/server';
import { AccionesError, AccionesView } from './acciones-view';

export const metadata: Metadata = { title: 'Acciones y ETF' };

/** Lista de acciones y ETF en seguimiento (los que tienen cotización), con precios en vivo. */
export default async function AccionesPage() {
  // Los favoritos hacen que las estrellas salgan ya marcadas en el HTML del servidor.
  const favoritesRequest = loadFavorites();
  favoritesRequest.catch(() => undefined);
  let overview: MarketOverview;
  try {
    // Tiempo de espera corto: con la API colgada el usuario ve antes el estado de error.
    overview = await getMarketOverview({ cache: 'no-store', timeoutMs: 5_000 });
  } catch (error) {
    // Una API caída o lenta no debe romper la página; cualquier otro error es un fallo de
    // programación y debe llegar al límite de errores de Next.
    if (isApiError(error)) return <AccionesError />;
    throw error;
  }
  return <AccionesView overview={overview} favorites={await favoritesRequest} />;
}
