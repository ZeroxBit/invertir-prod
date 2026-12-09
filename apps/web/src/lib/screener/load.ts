import type { SavedScreen, ScreenerQuery, ScreenerResponse } from '@invertir/shared';
import { getSavedScreens, getScreener } from '@/lib/api';
import { isSavedScreenList, isScreenerResponse } from './types';

/** Espera máxima de la API para el filtro del servidor: con la API colgada se ve antes el error. */
const SCREENER_TIMEOUT_MS = 8_000;

/** Espera máxima para los filtros guardados: no deben retrasar la tabla. */
const SAVED_TIMEOUT_MS = 4_000;

/**
 * El resultado del filtro para pintarlo en el servidor, o `null` si no se pudo pedir (API caída, lenta,
 * con un error o con una respuesta que no es el filtro). NUNCA lanza: la pantalla enseña el error con
 * «Reintentar».
 */
export async function loadScreener(
  query: ScreenerQuery,
  timeoutMs = SCREENER_TIMEOUT_MS,
): Promise<ScreenerResponse | null> {
  try {
    const response = await getScreener(query, { cache: 'no-store', timeoutMs });
    return isScreenerResponse(response) ? response : null;
  } catch {
    return null;
  }
}

/**
 * Los filtros guardados para pintarlos en el servidor, o `null` si no se pudieron pedir. NUNCA lanza:
 * sin ellos la página del filtro funciona igual.
 */
export async function loadSavedScreens(
  timeoutMs = SAVED_TIMEOUT_MS,
): Promise<SavedScreen[] | null> {
  try {
    const saved = await getSavedScreens({ cache: 'no-store', timeoutMs });
    return isSavedScreenList(saved) ? saved : null;
  } catch {
    return null;
  }
}
