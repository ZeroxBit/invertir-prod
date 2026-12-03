'use client';

import { useEffect } from 'react';
import { useFavorites } from '@/lib/favorites';

/** Cuánto tarda en desaparecer solo el aviso de error. */
export const NOTICE_TIMEOUT_MS = 10_000;

/**
 * Aviso discreto de los errores al guardar favoritos ("Has alcanzado el máximo de 30 favoritos…"),
 * con el texto de la API. Es una región `role="alert"` que siempre está en la página (vacía si no
 * hay error), para que los lectores de pantalla anuncien el mensaje cuando aparece. Se cierra con
 * el botón o solo, a los 10 s.
 */
export function FavoritesNotice() {
  const { error, dismissError } = useFavorites();
  const errorId = error?.id;

  useEffect(() => {
    if (errorId === undefined) return;
    const timer = setTimeout(dismissError, NOTICE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [errorId, dismissError]);

  return (
    <div
      role="alert"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
    >
      {error && (
        <div className="pointer-events-auto flex max-w-lg items-start gap-3 rounded-lg border border-negative/40 bg-surface px-4 py-3 text-sm shadow-lg">
          <p className="text-foreground">{error.message}</p>
          <button
            type="button"
            onClick={dismissError}
            className="shrink-0 cursor-pointer rounded-md px-2 py-0.5 font-medium text-accent hover:bg-accent/10"
          >
            Cerrar
          </button>
        </div>
      )}
    </div>
  );
}
