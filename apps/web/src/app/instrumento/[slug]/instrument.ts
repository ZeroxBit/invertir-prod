import { slugToSymbol, type InstrumentDetail } from '@invertir/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getInstrument, isApiError } from '@/lib/api';

/**
 * Instrumento de la ficha a partir del segmento `[slug]` de la URL, sin caché de datos
 * (`no-store`). Envuelta en `cache()` de React: el layout, la página y `generateMetadata` piden lo
 * mismo en una misma petición y la API recibe una sola llamada.
 *
 * Da `notFound()` si el slug no es un símbolo válido o si la API responde 404; cualquier otro
 * error (API caída) llega al límite de errores de `/instrumento`.
 */
export const loadInstrument = cache(async (slug: string): Promise<InstrumentDetail> => {
  const symbol = slugToSymbol(slug);
  if (!symbol) notFound();
  try {
    return await getInstrument(symbol, { cache: 'no-store' });
  } catch (error) {
    if (isApiError(error, 404)) notFound();
    throw error;
  }
});
