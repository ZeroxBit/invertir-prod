'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError } from '@/lib/api';

export interface Resource<T> {
  /** Último dato recibido para la clave actual (o, con `keepWhile`, el de antes mientras llega el nuevo). */
  data: T | null;
  /** Error de la última petición, o `null`. Con datos ya cargados, un fallo al refrescar no los borra. */
  error: unknown;
  /** Hay una petición en curso. */
  loading: boolean;
  /** Vuelve a pedir lo mismo sin borrar lo que se ve. */
  reload: () => void;
}

interface State<T> {
  key: string;
  keep: string | undefined;
  data: T | null;
  error: unknown;
  loading: boolean;
}

/**
 * Pide un dato a la API cuando cambia `key` y deja volver a pedirlo con `reload` (en segundo
 * plano: no borra lo que ya se ve). Solo cuenta la última petición; las anteriores se cancelan.
 * `keepWhile` (opcional): mientras no cambie, al cambiar `key` se conserva el dato anterior en
 * lugar de borrarlo (por ejemplo, otro rango del mismo gráfico).
 */
export function useResource<T>(
  key: string | null,
  fetcher: (signal: AbortSignal) => Promise<T>,
  keepWhile?: string,
): Resource<T> {
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });
  const controllerRef = useRef<AbortController | null>(null);
  const [state, setState] = useState<State<T>>({
    key: key ?? '',
    keep: keepWhile,
    data: null,
    error: null,
    loading: key !== null,
  });

  // Con otra clave el estado se reinicia durante el render (no hay un fotograma con datos ajenos).
  let current = state;
  if (key !== null && state.key !== key) {
    current = {
      key,
      keep: keepWhile,
      data: keepWhile !== undefined && keepWhile === state.keep ? state.data : null,
      error: null,
      loading: true,
    };
    setState(current);
  }

  /** Lanza la petición de `requestKey` (cancelando la anterior); el estado cambia al responder. */
  const run = useCallback((requestKey: string) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    fetcherRef
      .current(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setState((previous) =>
          previous.key === requestKey
            ? { ...previous, data, error: null, loading: false }
            : previous,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setState((previous) =>
          previous.key === requestKey ? { ...previous, error, loading: false } : previous,
        );
      });
  }, []);

  useEffect(() => {
    if (key === null) return;
    run(key);
    return () => controllerRef.current?.abort();
  }, [key, run]);

  const reload = useCallback(() => {
    if (key === null) return;
    setState((previous) => (previous.key === key ? { ...previous, loading: true } : previous));
    run(key);
  }, [key, run]);

  return { data: current.data, error: current.error, loading: current.loading, reload };
}
