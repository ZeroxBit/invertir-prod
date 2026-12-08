import { connection } from 'next/server';
import { getApiHealth, marketDataKindOf } from '@/lib/api-health';
import { SimulatedPricesBadge } from './simulated-prices-badge';

/**
 * Insignia "Precios simulados" si la API dice que sus cotizaciones son de prueba (`marketDataKind`
 * de `GET /health` es `mock`); con `real` o sin dato no pinta nada. Reutiliza la consulta de salud
 * del pie de página (`getApiHealth` está cacheada por petición), no añade otra. Nunca rompe la
 * página: sin API no hay insignia. Va dentro de `<Suspense>`.
 */
export async function MarketDataBadge({
  className,
  align,
}: {
  className?: string;
  align?: 'start' | 'end';
}) {
  // El origen de las cotizaciones depende de la petición: no se prerenderiza en el build.
  await connection();
  const kind = marketDataKindOf(await getApiHealth());
  return kind === 'mock' ? <SimulatedPricesBadge className={className} align={align} /> : null;
}
