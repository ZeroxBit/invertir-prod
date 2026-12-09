import {
  serializeScreenerParams,
  type SavedScreen,
  type SavedScreenInput,
  type ScreenerQuery,
  type ScreenerResponse,
} from '@invertir/shared';
import { fetchJson, type ApiRequestOptions } from './client';

/**
 * Llamadas a la API del filtro de acciones (Fase 6C). Los errores 400 y 409 llevan en el cuerpo un
 * `message` en español (`ApiError.message`).
 */

/**
 * `GET /screener?<la misma cadena de consulta que la URL de la web>`: las acciones y los ETF que
 * cumplen los filtros, ya ordenados, con las opciones de los selectores. La consulta se escribe con
 * el serializador de `@invertir/shared` (el mismo que la URL de la web); `vista` no se envía porque la
 * API la ignora. Responde 400 si un parámetro no es válido. Nunca se cachea.
 */
export function getScreener(
  query: ScreenerQuery,
  options: ApiRequestOptions = {},
): Promise<ScreenerResponse> {
  const params = serializeScreenerParams({ ...query, view: undefined });
  return fetchJson<ScreenerResponse>(`/screener${params === '' ? '' : `?${params}`}`, {
    cache: 'no-store',
    ...options,
  });
}

/** `GET /screener/saved`: los filtros guardados. */
export function getSavedScreens(options: ApiRequestOptions = {}): Promise<SavedScreen[]> {
  return fetchJson<SavedScreen[]>('/screener/saved', { cache: 'no-store', ...options });
}

/**
 * `POST /screener/saved` (201): guarda un filtro con nombre. Responde 409 si el nombre ya existe
 * (sin distinguir mayúsculas) y 400 si falta o sobra algo.
 */
export function createSavedScreen(
  input: SavedScreenInput,
  options: ApiRequestOptions = {},
): Promise<SavedScreen> {
  return fetchJson<SavedScreen>('/screener/saved', {
    ...options,
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** `PATCH /screener/saved/:id`: cambia el nombre y/o los parámetros de un filtro guardado. */
export function updateSavedScreen(
  id: number,
  patch: Partial<SavedScreenInput>,
  options: ApiRequestOptions = {},
): Promise<SavedScreen> {
  return fetchJson<SavedScreen>(`/screener/saved/${encodeURIComponent(id)}`, {
    ...options,
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

/** `DELETE /screener/saved/:id` (204, sin cuerpo). */
export function deleteSavedScreen(id: number, options: ApiRequestOptions = {}): Promise<void> {
  return fetchJson<void>(`/screener/saved/${encodeURIComponent(id)}`, {
    ...options,
    method: 'DELETE',
  });
}
