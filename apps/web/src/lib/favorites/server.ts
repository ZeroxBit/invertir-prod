import type { FavoritesResponse } from '@invertir/shared';
import { cache } from 'react';
import { getFavorites, isApiError } from '@/lib/api';
import { isFavoritesResponse } from './item';

/**
 * Favoritos para renderizar una página en el servidor, o `null` si la API no responde (o no tiene
 * favoritos todavía). Nunca lanza por un fallo de la API: la página sigue funcionando y el
 * cliente vuelve a pedir la lista por su cuenta. Envuelta en `cache()` de React: el layout y la
 * página piden lo mismo en una petición y la API recibe una sola llamada.
 */
export const loadFavorites = cache(async (): Promise<FavoritesResponse | null> => {
  try {
    const response = await getFavorites({ cache: 'no-store', timeoutMs: 3_000 });
    return isFavoritesResponse(response) ? response : null;
  } catch (error) {
    if (isApiError(error)) return null;
    throw error;
  }
});
