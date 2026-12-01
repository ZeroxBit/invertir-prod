'use client';

import { useEffect } from 'react';

/**
 * Se muestra si falla la carga de una ficha (por ejemplo, con la API caída). Está en
 * `/instrumento`, por encima del layout de la ficha, para que también recoja los fallos de la
 * cabecera.
 */
export default function InstrumentError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <section className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight">No se pudo cargar el instrumento</h1>
      <p className="mt-2 max-w-xl text-muted-foreground">
        Hubo un problema al pedir los datos del instrumento. Revisa que la API esté en marcha e
        inténtalo de nuevo.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="mt-6 inline-flex items-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90"
      >
        Reintentar
      </button>
    </section>
  );
}
