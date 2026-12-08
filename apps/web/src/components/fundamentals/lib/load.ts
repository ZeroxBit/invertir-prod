import { isApiError } from '@/lib/api';

/** Opciones de petición de los fundamentales: siempre sin caché (el estado cambia en segundos). */
export const NO_STORE = { cache: 'no-store' } as const;

/**
 * Convierte el fallo de una petición OPCIONAL (el resto de la página sigue sin ella) en `null`. Un
 * error que no es de la API es un fallo de programación y se propaga.
 */
export function orNull<T>(request: Promise<T>): Promise<T | null> {
  return request.catch((error: unknown) => {
    if (isApiError(error)) return null;
    throw error;
  });
}
