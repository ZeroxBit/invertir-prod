import { SAVED_SCREENS_MAX } from '@invertir/shared';
import { isApiError } from '@/lib/api';

/** Mensaje cuando el nombre ya lo usa otro filtro guardado. */
export const DUPLICATE_NAME_TEXT = 'Ya tienes un filtro guardado con ese nombre. Elige otro.';

/** Mensaje cuando ya hay el máximo de filtros guardados. */
export const LIMIT_TEXT = `Ya tienes ${SAVED_SCREENS_MAX} filtros guardados, el máximo. Borra alguno para guardar otro.`;

/** Qué se estaba haciendo cuando falló: decide el mensaje genérico. */
export type SavedAction = 'save' | 'rename' | 'delete' | 'load';

const GENERIC: Record<SavedAction, string> = {
  save: 'No se pudo guardar el filtro. Inténtalo de nuevo.',
  rename: 'No se pudo cambiar el nombre. Inténtalo de nuevo.',
  delete: 'No se pudo borrar el filtro. Inténtalo de nuevo.',
  load: 'No se pudieron cargar tus filtros guardados.',
};

/**
 * Texto en español para el fallo de una operación con los filtros guardados. Se distingue por el
 * código HTTP, nunca por el texto del mensaje:
 *
 * - 409 al guardar o renombrar: el nombre ya lo tiene otro filtro;
 * - 422 al guardar: ya hay el máximo de filtros (otra pestaña pudo llenar la lista; la lista llena
 *   en esta se avisa antes, sin llamar a la API);
 * - 400: el mensaje de la API, que va en español, o el genérico si no lo trae;
 * - 404 al renombrar o borrar: el filtro ya no existe;
 * - lo demás (red, API caída): el genérico.
 */
export function describeSavedError(failure: unknown, action: SavedAction): string {
  if (isApiError(failure)) {
    if (failure.status === 409) return DUPLICATE_NAME_TEXT;
    if (failure.status === 422 && action === 'save') return LIMIT_TEXT;
    if (failure.status === 404 && action !== 'save') return 'Ese filtro ya no existe.';
    if (failure.status === 400 && failure.body !== null) return failure.message;
  }
  return GENERIC[action];
}
